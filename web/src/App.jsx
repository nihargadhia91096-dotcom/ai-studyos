import {
    SignInButton,
    UserButton,
    useAuth,
    useUser,
} from "@clerk/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiRequest, streamApiRequest } from "./api.js";

const MarkdownMessage = lazy(
    () => import("./components/MarkdownMessage.jsx"),
);

function toWorkspaceDocument(document) {
    return {
        id: document.id,
        name: document.originalName,
        storageFilename: document.id,
        pages: document.totalPages,
        status: document.status,
    };
}

function App() {
    const { isLoaded, isSignedIn } = useAuth();

    if (!isLoaded) {
        return <main className="setup-card">Loading AI StudyOS…</main>;
    }

    if (isSignedIn) {
        return <StudyWorkspace />;
    }

    return (
        <main className="auth-card">
            <p className="eyebrow">Your private learning workspace</p>
            <h1>Study with your documents, not around them.</h1>
            <p>
                Upload a PDF, ask grounded questions, and return to every saved
                conversation when you need it.
            </p>
            <SignInButton mode="modal">
                <button className="primary-button">Sign in to StudyOS</button>
            </SignInButton>
        </main>
    );
}

function StudyWorkspace() {
    const { getToken } = useAuth();
    const { user } = useUser();
    const [theme, setTheme] = useState(
    () => localStorage.getItem("studyos-theme") || "light"
);

useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("studyos-theme", theme);
}, [theme]);
    const [conversations, setConversations] = useState([]);
    const [activeConversation, setActiveConversation] = useState(null);
    const [documents, setDocuments] = useState([]);
    const [selectedDocument, setSelectedDocument] = useState(null);
    const [question, setQuestion] = useState("");
    const [isLoading, setIsLoading] = useState(true);
    const [isSending, setIsSending] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [error, setError] = useState("");
    const trackedDocumentIds = useRef(new Set());

    const currentEmail = user?.primaryEmailAddress?.emailAddress;

    async function monitorDocument(documentId) {
        if (trackedDocumentIds.current.has(documentId)) {
            return;
        }
        trackedDocumentIds.current.add(documentId);

        try {
            for (let attempt = 0; attempt < 90; attempt += 1) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
                const payload = await apiRequest(
                    `/api/pdf/documents/${documentId}`,
                );
                const document = toWorkspaceDocument(payload.document);
                setDocuments((existing) =>
                    existing.map((item) =>
                        item.id === document.id ? document : item,
                    ),
                );
                setSelectedDocument((current) =>
                    current?.id === document.id ? document : current,
                );

                if (document.status === "READY") {
                    return;
                }
                if (document.status === "FAILED") {
                    setError(
                        payload.document.failureMessage ||
                            "PDF processing failed.",
                    );
                    return;
                }
            }
            setError(
                "The PDF is still processing. You can continue when its status changes to ready.",
            );
        } catch (requestError) {
            setError(requestError.message);
        } finally {
            trackedDocumentIds.current.delete(documentId);
        }
    }

    useEffect(() => {
        for (const document of documents) {
            if (
                document.status === "QUEUED" ||
                document.status === "PROCESSING"
            ) {
                void monitorDocument(document.id);
            }
        }
    }, [documents]);

    useEffect(() => {
        if (!user || !currentEmail) {
            return;
        }

        async function initializeWorkspace() {
            try {
                await apiRequest("/api/conversations/profile", {
                    getToken,
                    method: "POST",
                    body: {
                        email: currentEmail,
                        name: user.fullName || user.username || null,
                    },
                });
                const payload = await apiRequest("/api/conversations", { getToken });
                setConversations(payload.conversations);
                const documentPayload = await apiRequest("/api/pdf/documents", {
                    getToken,
                });
                setDocuments(
                    documentPayload.documents.map(toWorkspaceDocument),
                );
            } catch (requestError) {
                setError(requestError.message);
            } finally {
                setIsLoading(false);
            }
        }

        initializeWorkspace();
    }, [currentEmail, getToken, user]);

    async function openConversation(conversationId) {
        try {
            setError("");
            const payload = await apiRequest(`/api/conversations/${conversationId}`, {
                getToken,
            });
            setActiveConversation(payload.conversation);
        } catch (requestError) {
            setError(requestError.message);
        }
    }

    async function createConversation() {
        try {
            setError("");
            const payload = await apiRequest("/api/conversations", {
                getToken,
                method: "POST",
                body: { title: "New study session" },
            });
            const conversation = { ...payload.conversation, messages: [] };
            setConversations((existing) => [conversation, ...existing]);
            setActiveConversation(conversation);
        } catch (requestError) {
            setError(requestError.message);
        }
    }

    async function uploadDocument(event) {
        const file = event.target.files?.[0];
        event.target.value = "";

        if (!file) {
            return;
        }

        if (file.type !== "application/pdf") {
            setError("Choose a PDF document.");
            return;
        }

        const formData = new FormData();
        formData.append("pdf", file);
        setIsUploading(true);
        setError("");

        try {
            const payload = await apiRequest("/api/pdf/upload", {
                getToken,
                method: "POST",
                body: formData,
            });
            const document = toWorkspaceDocument(payload.document);
            setDocuments((existing) => [document, ...existing]);
            setSelectedDocument(document);
        } catch (requestError) {
            setError(requestError.message);
        } finally {
            setIsUploading(false);
        }
    }

    async function askQuestion(event) {
        event.preventDefault();
        const trimmedQuestion = question.trim();

        if (!trimmedQuestion || isSending) {
            return;
        }

        setIsSending(true);
        setError("");

        try {
            let conversation = activeConversation;

            if (!conversation) {
                const payload = await apiRequest("/api/conversations", {
                    getToken,
                    method: "POST",
                    body: { title: trimmedQuestion.slice(0, 80) },
                });
                conversation = { ...payload.conversation, messages: [] };
                setConversations((existing) => [conversation, ...existing]);
                setActiveConversation(conversation);
            }

            const history = conversation.messages
                .slice(-20)
                .map(({ role, content }) => ({
                    role: role.toLowerCase(),
                    content,
                }));
            const optimisticUserMessage = { role: "USER", content: trimmedQuestion };
            setActiveConversation((current) => ({
                ...current,
                messages: [...current.messages, optimisticUserMessage],
            }));
            setQuestion("");

            let streamedAnswer = "";
            let streamedSources = [];
            const searchPayload = await streamApiRequest("/api/pdf/search/stream", {
                getToken,
                body: {
                    query: trimmedQuestion,
                    filename: selectedDocument?.storageFilename,
                    history,
                },
                onSources: (sources) => { streamedSources = sources; },
                onToken: (token) => {
                    streamedAnswer += token;
                    setActiveConversation((current) => ({
                        ...current,
                        messages: [
                            ...current.messages.filter((message) => message.role !== "ASSISTANT" || message.streaming !== true),
                            { role: "ASSISTANT", content: streamedAnswer, sources: streamedSources, streaming: true },
                        ],
                    }));
                },
            });

            const answerMessage = {
                role: "ASSISTANT",
                content: searchPayload.answer || streamedAnswer,
                sources: streamedSources,
            };
            await apiRequest(`/api/conversations/${conversation.id}/messages`, {
                getToken,
                method: "POST",
                body: optimisticUserMessage,
            });
            await apiRequest(`/api/conversations/${conversation.id}/messages`, {
                getToken,
                method: "POST",
                body: answerMessage,
            });
            setActiveConversation((current) => ({
                ...current,
                messages: [...current.messages.filter((message) => message.streaming !== true), answerMessage],
            }));
        } catch (requestError) {
            setError(requestError.message);
        } finally {
            setIsSending(false);
        }
    }

    return (
        <main className="workspace">
            <aside className="sidebar">
                <div className="brand">AI StudyOS</div>
                <button className="primary-button full-width" onClick={createConversation}>
                    + New session
                </button>
                <div className="conversation-list">
                    {isLoading ? <p>Loading sessions…</p> : null}
                    {conversations.map((conversation) => (
                        <button
                            className={
                                activeConversation?.id === conversation.id
                                    ? "conversation active"
                                    : "conversation"
                            }
                            key={conversation.id}
                            onClick={() => openConversation(conversation.id)}
                        >
                            {conversation.title}
                        </button>
                    ))}
                </div>
                <div className="account"><UserButton /> <span>{user?.firstName || "Account"}</span></div>
            </aside>

            <section className="study-panel">
                <header>
                    <div>
                        <p className="eyebrow">Grounded study assistant</p>
                        <h1>{activeConversation?.title || "Start a study session"}</h1>
                    </div>
                 <div className="header-actions">
    <button
        className="theme-toggle"
        type="button"
        onClick={() => setTheme(theme === "light" ? "dark" : "light")}
    >
        {theme === "light" ? "🌙 Dark mode" : "☀️ Light mode"}
    </button>

    <label className="upload-button">
        {isUploading ? "Uploading PDF…" : "Upload PDF"}
        <input
            accept="application/pdf"
            disabled={isUploading}
            onChange={uploadDocument}
            type="file"
        />
    </label>
</div>
                </header>

                {documents.length ? (
                    <label className="document-picker">
                        Search within
                        <select
                            onChange={(event) =>
                                setSelectedDocument(
                                    documents.find((document) => document.storageFilename === event.target.value) || null,
                                )
                            }
                            value={selectedDocument?.storageFilename || ""}
                        >
                            <option value="">All uploaded documents</option>
                            {documents.map((document) => (
                                <option key={document.storageFilename} value={document.storageFilename}>
                                    {document.name} · {document.pages ? `${document.pages} pages` : document.status.toLowerCase()}
                                </option>
                            ))}
                        </select>
                    </label>
                ) : (
                    <p className="hint">Upload a PDF to begin asking document-grounded questions.</p>
                )}

                {error ? <p className="error-message">{error}</p> : null}

                <div className="messages">
                    {activeConversation?.messages?.map((message, index) => (
                        <article className={`message ${message.role.toLowerCase()}`} key={`${message.createdAt || index}-${message.role}`}>
                            <div className="message-content">
    <Suspense fallback={<span>Loading formatted response…</span>}>
        <MarkdownMessage content={message.content} />
    </Suspense>
</div>
                            {message.sources?.length ? (
                                <details>
                                    <summary>Sources</summary>
                                    {message.sources.map((source) => (
                                        <p className="source" key={`${source.filename}-${source.chunkIndex}`}>
                                            {source.originalName}, page {source.page || "?"}
                                        </p>
                                    ))}
                                </details>
                            ) : null}
                        </article>
                    ))}
                </div>

                <form className="question-form" onSubmit={askQuestion}>
                    <textarea
                        maxLength={20_000}
                        onChange={(event) => setQuestion(event.target.value)}
                        placeholder="Ask about your study material…"
                        value={question}
                    />
                    <button
                        className="primary-button"
                        disabled={
                            isSending ||
                            isUploading ||
                            (selectedDocument && selectedDocument.status !== "READY")
                        }
                        type="submit"
                    >
                        {isSending ? "Thinking…" : "Ask"}
                    </button>
                </form>
            </section>
        </main>
    );
}

export default App;
