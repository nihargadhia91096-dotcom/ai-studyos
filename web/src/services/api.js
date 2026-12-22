const apiBaseUrl = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

async function apiRequest(path, { getToken, method = "GET", body, signal } = {}) {
    const token = getToken ? await getToken() : null;
    const isFormData = body instanceof FormData;
    const response = await fetch(`${apiBaseUrl}${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body && !isFormData ? { "Content-Type": "application/json" } : {}),
        },
        body: isFormData ? body : body ? JSON.stringify(body) : undefined,
        signal,
    });

    if (response.status === 204) {
        return null;
    }

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        const fallbackMessage = response.status === 504
            ? "The AI response took too long. Please try again."
            : "The request could not be completed.";
        throw new Error(payload.message || fallbackMessage);
    }

    return payload;
}

export { apiRequest };
