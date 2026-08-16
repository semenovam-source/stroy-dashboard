# -*- coding: utf-8 -*-
"""
ETL-загрузчик документов подрядчиков (Урок 2).

Читает разные по формату файлы из папки «Январь» (Excel + PDF КС-2),
приводит их к единой структуре и грузит в базу project-dashboard/data/projects.db:
  contractors / contractor_aliases / contractor_documents / contractor_expenses / import_warnings

Логика соответствует конспекту урока:
- у каждого формата — своё правило разбора;
- подрядчик определяется по ИНН (+ маппинг вариантов названия через contractor_aliases);
- проект определяется по названию ЖК; неизвестный проект (ЖК «Люкс») заводится + предупреждение;
- PDF-акты КС-2 — это ПОДТВЕРЖДЕНИЕ уже загруженных Excel-отчётов: сумму не дублируем
  (is_confirmation=1), а связываем с исходным документом;
- расхождения и новые сущности попадают в журнал import_warnings.

Запуск:  python etl/load_contractors.py ["путь к папке с файлами"]
"""
import os
import re
import sys
import hashlib
import sqlite3
import pandas as pd
import pdfplumber

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))              # ...\Cursor_Проект
DB = os.path.join(os.path.dirname(HERE), "data", "projects.db")
DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "Январь")
PERIOD = "2026-01"

# соответствие «этапов» подрядчиков этапам из смет проектов
STAGE_MAP = {
    "нулевой цикл": "Нулевой цикл",
    "монолит": "Нулевой цикл",
    "подготовка площадки": "Подготовка строительной площадки",
    "проектирование": "Проектирование",
    "геодези": "Проектирование",
}


def map_stage(text):
    if not text:
        return None
    low = str(text).lower()
    for key, val in STAGE_MAP.items():
        if key in low:
            return val
    return None


def num(x):
    """Достаёт число из «грязной» ячейки (пробелы, руб., запятая-разделитель)."""
    if x is None:
        return None
    s = str(x).replace("\xa0", "").replace(" ", "").replace(",", ".")
    s = re.sub(r"[^0-9.\-]", "", s)
    if s in ("", "-", ".", "--"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def file_hash(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


# ----------------------------------------------------------------------------
conn = sqlite3.connect(DB)
conn.execute("PRAGMA foreign_keys = ON")
cur = conn.cursor()

# идемпотентность: чистим таблицы подрядчиков перед загрузкой
for t in ["import_warnings", "contractor_expenses", "contractor_documents",
          "contractor_aliases", "contractors"]:
    cur.execute(f"DELETE FROM {t}")
conn.commit()

warnings = []


def warn(source_file, message, level="warning", document_id=None):
    warnings.append((document_id, source_file, level, message))
    cur.execute(
        "INSERT INTO import_warnings(document_id, source_file, level, message) VALUES (?,?,?,?)",
        (document_id, source_file, level, message),
    )


def get_or_create_contractor(name, inn=None, phone=None, email=None):
    name = name.strip()
    if inn:
        row = cur.execute("SELECT id FROM contractors WHERE inn = ?", (inn,)).fetchone()
        if row:
            cur.execute("INSERT OR IGNORE INTO contractor_aliases(contractor_id, alias) VALUES (?,?)",
                        (row[0], name))
            return row[0], False
    row = cur.execute("SELECT contractor_id FROM contractor_aliases WHERE alias = ?", (name,)).fetchone()
    if row:
        return row[0], False
    row = cur.execute("SELECT id FROM contractors WHERE name = ?", (name,)).fetchone()
    if row:
        cid = row[0]
        is_new = False
    else:
        cur.execute("INSERT INTO contractors(name, inn, phone, email) VALUES (?,?,?,?)",
                    (name, inn, phone, email))
        cid = cur.lastrowid
        is_new = True
    cur.execute("INSERT OR IGNORE INTO contractor_aliases(contractor_id, alias) VALUES (?,?)", (cid, name))
    return cid, is_new


def find_project(short):
    """short: 'Огни' / 'Северный' / ... ; ищем существующий проект по вхождению."""
    row = cur.execute("SELECT id, name FROM projects WHERE name LIKE ?", (f"%{short}%",)).fetchone()
    return row  # (id, name) | None


def get_or_create_project(short):
    row = find_project(short)
    if row:
        return row[0], False
    name = short if short.lower().startswith("жк") else f"ЖК {short}"
    cur.execute("INSERT INTO projects(name) VALUES (?)", (name,))
    return cur.lastrowid, True


def add_document(contractor_id, project_id, doc_type, doc_number, doc_date,
                 source_file, path, total_amount=0, vat_amount=0,
                 is_confirmation=0, confirms_document_id=None, status="ok", note=None):
    cur.execute(
        """INSERT INTO contractor_documents
           (contractor_id, project_id, doc_type, doc_number, doc_date, period,
            source_file, file_hash, total_amount, vat_amount, is_confirmation,
            confirms_document_id, status, note)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (contractor_id, project_id, doc_type, doc_number, doc_date, PERIOD,
         source_file, file_hash(path), int(round(total_amount or 0)), int(round(vat_amount or 0)),
         is_confirmation, confirms_document_id, status, note),
    )
    return cur.lastrowid


def add_expense(document_id, contractor_id, project_id, description, amount,
                stage=None, category=None, line_no=None, unit=None,
                qty_plan=None, qty_fact=None, price=None):
    cur.execute(
        """INSERT INTO contractor_expenses
           (document_id, contractor_id, project_id, stage, category, line_no,
            description, unit, qty_plan, qty_fact, price, amount)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (document_id, contractor_id, project_id, stage, category, line_no,
         description, unit, qty_plan, qty_fact, price, int(round(amount or 0))),
    )


def read_sheet(path, sheet=0):
    return pd.read_excel(path, sheet_name=sheet, header=None)


# ============================================================================
# 1. МонолитСтрой — отчёт о выполненных работах (2 объекта в одном файле)
# ============================================================================
def load_monolitstroy(path):
    fname = os.path.basename(path)
    df = read_sheet(path)
    cid, new_c = get_or_create_contractor("ООО «МонолитСтрой»", inn="7701234567",
                                          phone="+7 (495) 100-01-01", email="monolit@stroymsk.ru")
    doc_id = add_document(cid, None, "отчёт о работах", "Отчёт 01-2026", "2026-01-31",
                          fname, path, note="Несколько объектов")
    total = 0
    cur_proj_id = None
    cur_stage = None
    for _, row in df.iterrows():
        c0 = "" if pd.isna(row[0]) else str(row[0]).strip()
        c1 = "" if pd.isna(row[1]) else str(row[1]).strip()
        m = re.search(r"ОБЪЕКТ:\s*ЖК\s*«([^»]+)»(.*)", c0)
        if m:
            short = m.group(1)
            pid, new_p = get_or_create_project(short)
            cur_proj_id = pid
            cur_stage = map_stage(m.group(2))
            if new_p:
                warn(fname, f"Создан новый проект «ЖК {short}» (не было в сметах)", document_id=doc_id)
            continue
        # строка работы: в c0 число (номер), c1 — наименование
        if c0.isdigit() and c1:
            amount = num(row[6])
            if amount is None:
                continue
            add_expense(doc_id, cid, cur_proj_id, c1, amount, stage=cur_stage,
                        category="работа", line_no=int(c0), unit=(None if pd.isna(row[2]) else str(row[2])),
                        qty_plan=num(row[3]), qty_fact=num(row[4]), price=num(row[5]))
            total += amount
    cur.execute("UPDATE contractor_documents SET total_amount = ? WHERE id = ?", (int(round(total)), doc_id))
    return doc_id, total


# ============================================================================
# 2. СпецТехника — табель техники (смены × ставка из листа «Ставки»)
# ============================================================================
def load_spetstehnika(path):
    fname = os.path.basename(path)
    tab = read_sheet(path, "Табель январь")
    rates_df = read_sheet(path, "Ставки")
    # ставки: столбец 0 = госномер, столбец 1 = ставка
    rates = {}
    for _, r in rates_df.iterrows():
        gn = "" if pd.isna(r[0]) else str(r[0]).strip()
        if re.match(r"^[А-Я]\d{3}", gn):
            rates[gn] = num(r[1])
    cid, _ = get_or_create_contractor("ООО «СпецТехника»", inn="7798765432",
                                      email="спецтехника@mail.ru", phone="+7(812)200-02-02")
    # альтернативное написание из файла
    cur.execute("INSERT OR IGNORE INTO contractor_aliases(contractor_id, alias) VALUES (?,?)",
                (cid, "СпецТехника ООО"))
    pid, _ = get_or_create_project("Северный")
    doc_id = add_document(cid, pid, "табель техники", "СТ-СПБ-2024/11", "2026-01-31", fname, path)
    total = 0
    for _, row in tab.iterrows():
        gn = "" if pd.isna(row[1]) else str(row[1]).strip()
        if gn not in rates:
            continue
        shifts = sum((num(row[i]) or 0) for i in (2, 3, 4, 5))
        rate = rates.get(gn) or 0
        amount = shifts * rate
        name = "" if pd.isna(row[0]) else str(row[0]).strip()
        add_expense(doc_id, cid, pid, f"Аренда: {name} ({gn})", amount,
                    stage=None, category="техника", unit="смена",
                    qty_fact=shifts, price=rate)
        total += amount
    cur.execute("UPDATE contractor_documents SET total_amount = ? WHERE id = ?", (int(round(total)), doc_id))
    return doc_id, total


# ============================================================================
# 3. СтройМаркет — товарная накладная (материалы, сумма = кол-во × цена)
# ============================================================================
def load_stroymarket(path):
    fname = os.path.basename(path)
    df = read_sheet(path)
    cid, _ = get_or_create_contractor("ООО «СтройМаркет»", inn="7712345678")
    pid, _ = get_or_create_project("Уральский")
    doc_id = add_document(cid, pid, "накладная", "СМ-0089", "2026-01-28", fname, path)
    total = 0
    for _, row in df.iterrows():
        c0 = "" if pd.isna(row[0]) else str(row[0]).strip()
        if not c0.isdigit():
            continue
        qty = num(row[4])
        price = num(row[5])
        if qty is None or price is None:
            continue
        amount = qty * price
        add_expense(doc_id, cid, pid, str(row[2]).strip(), amount,
                    stage=None, category="материал", line_no=int(c0),
                    unit=(None if pd.isna(row[3]) else str(row[3])),
                    qty_fact=qty, price=price)
        total += amount
    cur.execute("UPDATE contractor_documents SET total_amount = ? WHERE id = ?", (int(round(total)), doc_id))
    return doc_id, total


# ============================================================================
# 4. ГеоПроект — акт сдачи-приёмки услуг (одна строка суммы)
# ============================================================================
def load_geoproekt(path):
    fname = os.path.basename(path)
    df = read_sheet(path)
    cid, _ = get_or_create_contractor("ООО «ГеоПроект»", inn="6612345678")
    pid, _ = get_or_create_project("Уральский")
    doc_id = add_document(cid, pid, "акт услуг", "ГП-07", "2026-01-28", fname, path)
    total = 0
    for _, row in df.iterrows():
        c1 = "" if pd.isna(row[1]) else str(row[1]).strip()
        amount = num(row[3])
        if "изыскания" in c1.lower() and amount:
            add_expense(doc_id, cid, pid, c1, amount, stage="Проектирование", category="услуга")
            total += amount
    cur.execute("UPDATE contractor_documents SET total_amount = ? WHERE id = ?", (int(round(total)), doc_id))
    return doc_id, total


# ============================================================================
# PDF КС-2 — акт о приёмке выполненных работ (подтверждение или новый расход)
# ============================================================================
def parse_ks2(path):
    with pdfplumber.open(path) as pdf:
        page = pdf.pages[0]
        text = page.extract_text() or ""
        tables = page.extract_tables()
    info = {"text": text, "tables": tables}
    # подрядчик + ИНН — шапки бывают разные («Подрядчик:» или «Исполнитель (подрядчик):»)
    contractor, inn = None, None
    for pat in (r"Исполнитель\s*\(подрядчик\):\s*(ООО\s*«[^»]+»|[^,]+?)\s*,.*?ИНН\s*(\d+)",
                r"Подрядчик:\s*(ООО\s*«[^»]+»|[^,]+?)\s*,.*?ИНН\s*(\d+)"):
        m = re.search(pat, text, re.S)
        if m:
            contractor, inn = m.group(1).strip(), m.group(2)
            break
    if not contractor:
        m = re.search(r"(ООО\s*«[^»]+»)\s*\|\s*ИНН\s*(\d+)", text)
        if m:
            contractor, inn = m.group(1).strip(), m.group(2)
    info["contractor"], info["inn"] = contractor, inn
    # проект: «Стройка: ЖК «X»» либо «... комплекс «X»»
    short = None
    for pat in (r"Стройка:\s*ЖК\s*«([^»]+)»", r"комплекс\s*«([^»]+)»",
                r"Объект[^:]*:\s*[^«]*«([^»]+)»"):
        m = re.search(pat, text)
        if m:
            short = m.group(1)
            break
    info["project_short"] = short
    m = re.search(r"(КС2-\S+|Акт\s*№\s*\S+|ПА-\S+)", text)
    info["doc_number"] = m.group(1).replace("Акт №", "").strip() if m else None
    m = re.search(r"(\d{2}\.\d{2}\.\d{4})", text)
    info["doc_date"] = m.group(1) if m else None
    return info


def load_ks2(path):
    fname = os.path.basename(path)
    info = parse_ks2(path)
    inn = info["inn"]
    short = info["project_short"]
    # существует ли уже Excel-документ этого подрядчика за период → тогда это подтверждение
    excel_doc = None
    if inn:
        excel_doc = cur.execute(
            """SELECT d.id FROM contractor_documents d
               JOIN contractors c ON c.id = d.contractor_id
               WHERE c.inn = ? AND d.is_confirmation = 0 AND d.period = ?
               ORDER BY d.id LIMIT 1""",
            (inn, PERIOD),
        ).fetchone()

    cname = info["contractor"] or "Неизвестный подрядчик"
    cid, new_c = get_or_create_contractor(cname, inn=inn)
    pid, new_p = (None, False)
    if short:
        pid, new_p = get_or_create_project(short)

    # сумма акта (для отображения) — только строки таблицы работ (>=8 колонок),
    # чтобы не захватить служебные строки вроде «Код формы 0322005»
    act_total = 0
    for tbl in info["tables"]:
        for r in tbl:
            if r and r[0] and str(r[0]).strip().isdigit() and len(r) >= 8:
                val = num(r[-1])
                if val:
                    act_total += val

    if excel_doc:
        # ПОДТВЕРЖДЕНИЕ: не дублируем сумму
        doc_id = add_document(cid, pid, "КС-2 (акт)", info["doc_number"], info["doc_date"],
                              fname, path, total_amount=act_total, is_confirmation=1,
                              confirms_document_id=excel_doc[0],
                              note="Подтверждает Excel-отчёт этого подрядчика")
        # сверяем сумму акта с суммой отчёта этого подрядчика по тому же проекту
        confirmed_sum = 0
        if pid:
            confirmed_sum = cur.execute(
                """SELECT COALESCE(SUM(e.amount), 0) FROM contractor_expenses e
                   JOIN contractor_documents d ON d.id = e.document_id
                   WHERE e.contractor_id = ? AND e.project_id = ? AND d.is_confirmation = 0""",
                (cid, pid),
            ).fetchone()[0]
        if confirmed_sum and abs(act_total - confirmed_sum) > max(1, 0.005 * confirmed_sum):
            diff = act_total - confirmed_sum
            msg = (f"Сумма акта КС-2 ({act_total:,.0f} ₽) расходится с отчётом "
                   f"({confirmed_sum:,.0f} ₽) на {diff:+,.0f} ₽").replace(",", " ")
            warn(fname, msg, level="warning", document_id=doc_id)
        return doc_id, 0, "confirmation"

    # НЕТ Excel-документа → самостоятельный расход
    doc_id = add_document(cid, pid, "КС-2 (акт)", info["doc_number"], info["doc_date"],
                          fname, path, status="warning",
                          note="Нет Excel-отчёта — загружен как самостоятельный расход")
    if new_c:
        warn(fname, f"Новый подрядчик «{cname}» (ИНН {inn}) — не встречался ранее", document_id=doc_id)
    if pid:
        has_smeta = cur.execute("SELECT COUNT(*) FROM project_tasks WHERE project_id = ?", (pid,)).fetchone()[0]
        if not has_smeta:
            warn(fname, f"Проект «{short}» — нет сметы в базе, расход не с чем сравнивать (план-факт неполный)",
                 document_id=doc_id)
    else:
        warn(fname, "Не удалось определить проект по документу", level="error", document_id=doc_id)
    total = 0
    stage = map_stage(info["text"])
    for tbl in info["tables"]:
        for r in tbl:
            if r and r[0] and str(r[0]).strip().isdigit() and len(r) >= 8:
                amount = num(r[-1])
                if not amount:
                    continue
                desc = re.sub(r"\s+", " ", str(r[1] or "")).strip()
                add_expense(doc_id, cid, pid, desc or "Работа по акту КС-2", amount,
                            stage=stage, category="работа", line_no=int(str(r[0]).strip()),
                            unit=(str(r[3]).strip() if r[3] else None),
                            qty_fact=num(r[4]), price=num(r[-2]))
                total += amount
    cur.execute("UPDATE contractor_documents SET total_amount = ? WHERE id = ?", (int(round(total)), doc_id))
    return doc_id, total, "standalone"


# ============================================================================
def main():
    print(f"База: {DB}")
    print(f"Папка с файлами: {DATA}\n")

    excel_loaders = [
        ("Подрядчик1_МонолитСтрой_январь2026.xlsx", load_monolitstroy),
        ("Подрядчик2_СпецТехника_январь2026.xlsx", load_spetstehnika),
        ("Подрядчик3_СтройМаркет_накладная_СМ0089.xlsx", load_stroymarket),
        ("Подрядчик4_ГеоПроект_акт_ГП07.xlsx", load_geoproekt),
    ]

    print("=== EXCEL (расходы) ===")
    for fname, loader in excel_loaders:
        path = os.path.join(DATA, fname)
        if not os.path.exists(path):
            print(f"  ! нет файла: {fname}")
            continue
        doc_id, total = loader(path)
        print(f"  {fname}: сумма {int(round(total)):,} ₽".replace(",", " "))

    print("\n=== PDF КС-2 ===")
    for fname in sorted(os.listdir(DATA)):
        if not fname.lower().endswith(".pdf"):
            continue
        path = os.path.join(DATA, fname)
        doc_id, total, kind = load_ks2(path)
        if kind == "confirmation":
            print(f"  {fname}: подтверждение (сумма не дублируется)")
        else:
            print(f"  {fname}: самостоятельный расход {int(round(total)):,} ₽".replace(",", " "))

    conn.commit()

    print("\n=== ПРЕДУПРЕЖДЕНИЯ ===")
    for row in cur.execute("SELECT level, source_file, message FROM import_warnings ORDER BY id"):
        print(f"  [{row[0]}] {row[1]}: {row[2]}")

    conn.close()
    print("\nГотово.")


if __name__ == "__main__":
    main()
