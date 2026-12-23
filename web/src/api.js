import { getToken as getClerkToken } from "@clerk/react";

const configuredApiBaseUrl = import.meta.env.VITE_API_URL?.trim();
const apiBaseUrl = (
    configuredApiBaseUrl ||
    (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");

function getApiUrl(path) {
    if (!apiBaseUrl) {
        throw new Error(
            "API URL is not configured. Set VITE_API_URL in Vercel and redeploy.",
        );
    }
    return `${apiBaseUrl}${path}`;
}

async function authenticatedFetch(url, options) {
    let token = await getClerkToken();
    const send = async (authToken) => {
        try {
            return await fetch(url, {
                ...options,
                headers: {
                    ...options.headers,
                    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
                },
            });
        } catch (error) {
            if (error instanceof TypeError) {
                throw new Error(
                    "Could not reach the API. Check VITE_API_URL and the API's " +
                        "FRONTEND_ORIGIN or FRONTEND_ORIGINS settings.",
                    { cause: error },
                );
            }
            throw error;
        }
    };

    let response = await send(token);
    if (response.status === 401) {
        const freshToken = await getClerkToken({ skipCache: true });
        if (freshToken && freshToken !== token) {
            response = await send(freshToken);
        }
    }

    return response;
}

async function apiRequest(path, { method = "GET", body, signal } = {}) {
    const isFormData = body instanceof FormData;
    const response = await authenticatedFetch(getApiUrl(path), {
        method,
        signal,
        headers: {
            ...(body && !isFormData ? { "Content-Type": "application/json" } : {}),
        },
        body: isFormData ? body : body ? JSON.stringify(body) : undefined,
    });

    if (response.status === 204) {
        return null;
    }

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(payload.message || "The request could not be completed.");
    }

    return payload;
}

async function streamApiRequest(path, { body, onSources, onToken, signal } = {}) {
    const response = await authenticatedFetch(getApiUrl(path), {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
    });
    if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || "The request could not be completed.");
    }
    if (!response.body) throw new Error("Streaming is not supported by this browser.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalPayload = { answer: "", sources: [] };
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";
        for (const raw of events) {
            const event = raw.match(/^event: (.+)$/m)?.[1];
            const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
            if (!dataLine) continue;
            const data = JSON.parse(dataLine.slice(6));
            if (event === "sources") { finalPayload.sources = data; onSources?.(data); }
            else if (event === "token") { finalPayload.answer += data; onToken?.(data); }
            else if (event === "done") finalPayload = { ...finalPayload, ...data };
            else if (event === "error") throw new Error(data.message || "Streaming failed.");
        }
    }
    return finalPayload;
}

export { apiRequest, streamApiRequest };
