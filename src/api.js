export async function requestJson(url, options) {
  const response = await fetch(url, options);
  let data = {};
  try {
    data = await response.json();
  } catch (error) {
    data = {};
  }
  if (!response.ok) {
    const details = data.errors?.map((error) => error.message).join("; ");
    throw new Error(details || data.message || "Запрос не выполнен");
  }
  return data;
}
