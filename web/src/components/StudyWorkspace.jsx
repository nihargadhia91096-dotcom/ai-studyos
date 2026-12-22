import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { UserButton, useAuth, useUser } from "@clerk/react";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../services/api.js";

function StudyWorkspace() {
    const { getToken } = useAuth();
    const { user } = useUser();
    const [theme, setTheme] = useState(
        () => localStorage.getItem("studyos-theme") || "light",
    );
    const [conversations, setConversations] = useState([]);
    const [activeConversation, setActiveConversation] = useState(null);
    const [documents, setDocuments] = useState([]);
    const [selectedDocument, setSelectedDocument] = useState(null);
    const [question, setQuestion] = useState("");
    const [isLoading, setIsLoading] = useState(true);
    const [isSending, setIsSending] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [error, setError] = useState("");
    const questionControllerRef = useRef(null);
    const questionRequestIdRef = useRef(0);
    const conversationRequestIdRef = useRef(0);

    const currentEmail = user?.primaryEmailAddress?.emailAddress;

    useEffect(() => {
        document.documentElement.setAttribute("data-theme", theme);
        localStorage.setItem("studyos-theme", theme);
    }, [theme]);

    useEffect(
        () => () => {
            questionRequestIdRef.current += 1;
            questionControllerRef.current?.abort();
        },
        [],
    );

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
            } catch (requestError) {
                setError(requestError.message);
            } finally {
                setIsLoading(false);
            }
        }

        initializeWorkspace();
    }, [currentEmail, getToken, user]);

    async function openConversation(conversationId) {
        stopCurrentQuestion();
        const requestId = ++conversationRequestIdRef.current;

        try {
            setError("");
            const payload = await apiRequest(`/api/conversations/${conversationId}`, {
                getToken,
            });
            if (requestId === conversationRequestIdRef.current) {
                setActiveConversation(payload.conversation);
            }
        } catch (requestError) {
            if (requestId === conversationRequestIdRef.current) {
                setError(requestError.message);
            }
        }
    }

    async function createConversation() {
        stopCurrentQuestion();
        const requestId = ++conversationRequestIdRef.current;

        try {
            setError("");
            const payload = await apiRequest("/api/conversations", {
                getToken,
                method: "POST",
                body: { title: "New study session" },
            });
            if (requestId !== conversationRequestIdRef.current) {
                return;
            }
            const conversation = { ...payload.conversation, messages: [] };
            setConversations((existing) => [conversation, ...existing]);
            setActiveConversation(conversation);
        } catch (requestError) {
            if (requestId === conversationRequestIdRef.current) {
                setError(requestError.message);
            }
        }
    }

    async function deleteConversation(conversation) {
        const confirmed = window.confirm(
            `Delete "${conversation.title}"? This cannot be undone.`,
        );

        if (!confirmed) {
            return;
        }

        stopCurrentQuestion();
        const requestId = ++conversationRequestIdRef.current;

        try {
            setError("");
            await apiRequest(`/api/conversations/${conversation.id}`, {
                getToken,
                method: "DELETE",
            });

            if (requestId !== conversationRequestIdRef.current) {
                return;
            }

            setConversations((existing) =>
                existing.filter(({ id }) => id !== conversation.id),
            );
            setActiveConversation((current) =>
                current?.id === conversation.id ? null : current,
            );
        } catch (requestError) {
            if (requestId === conversationRequestIdRef.current) {
                setError(requestError.message);
            }
        }
    }

    function stopCurrentQuestion() {
        questionRequestIdRef.current += 1;
        questionControllerRef.current?.abort();
        questionControllerRef.current = null;
        setIsSending(false);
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
            const document = {
                name: payload.filename,
                storageFilename: payload.storageFilename,
                pages: payload.totalPages,
            };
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

        const requestId = ++questionRequestIdRef.current;
        const controller = new AbortController();
        questionControllerRef.current = controller;
        const isCurrentRequest = () =>
            questionRequestIdRef.current === requestId &&
            !controller.signal.aborted;

        setIsSending(true);
        setError("");

        try {
            let conversation = activeConversation;

            if (!conversation) {
                const payload = await apiRequest("/api/conversations", {
                    getToken,
                    method: "POST",
                    body: { title: trimmedQuestion.slice(0, 80) },
                    signal: controller.signal,
                });
                if (!isCurrentRequest()) {
                    return;
                }
                conversation = { ...payload.conversation, messages: [] };
                setConversations((existing) => [conversation, ...existing]);
                setActiveConversation(conversation);
            }

            const history = conversation.messages.map(({ role, content }) => ({
                role: role.toLowerCase(),
                content,
            }));
            const optimisticUserMessage = { role: "USER", content: trimmedQuestion };
            setActiveConversation((current) => ({
                ...current,
                messages: [...current.messages, optimisticUserMessage],
            }));
            setQuestion("");

            const searchPayload = await apiRequest("/api/pdf/search", {
                getToken,
                method: "POST",
                body: {
                    query: trimmedQuestion,
                    filename: selectedDocument?.storageFilename,
                    history,
                },
                signal: controller.signal,
            });
            if (!isCurrentRequest()) {
                return;
            }

            const answerMessage = {
                role: "ASSISTANT",
                content: searchPayload.answer,
                sources: searchPayload.sources,
            };
            await apiRequest(`/api/conversations/${conversation.id}/messages`, {
                getToken,
                method: "POST",
                body: optimisticUserMessage,
                signal: controller.signal,
            });
            await apiRequest(`/api/conversations/${conversation.id}/messages`, {
                getToken,
                method: "POST",
                body: answerMessage,
                signal: controller.signal,
            });
            if (isCurrentRequest()) {
                setActiveConversation((current) =>
                    current?.id === conversation.id
                        ? {
                              ...current,
                              messages: [...current.messages, answerMessage],
                          }
                        : current,
                );
            }
        } catch (requestError) {
            if (isCurrentRequest()) {
                setError(requestError.message);
            }
        } finally {
            if (isCurrentRequest()) {
                questionControllerRef.current = null;
                setIsSending(false);
            }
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
                        <div className="conversation-row" key={conversation.id}>
                            <button
                                className={
                                    activeConversation?.id === conversation.id
                                        ? "conversation active"
                                        : "conversation"
                                }
                                onClick={() => openConversation(conversation.id)}
                            >
                                {conversation.title}
                            </button>
                            <button
                                aria-label={`Delete ${conversation.title}`}
                                className="delete-conversation"
                                onClick={() => deleteConversation(conversation)}
                                title="Delete session"
                                type="button"
                            >
                                <svg aria-hidden="true" viewBox="0 0 24 24">
                                    <path d="M4 7h16M10 11v6m4-6v6M9 7l1-2h4l1 2m-9 0 1 13h10l1-13" />
                                </svg>
                            </button>
                        </div>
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
        {isUploading ? "Processing PDF…" : "Upload PDF"}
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
                                    {document.name} · {document.pages} pages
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
    <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {message.content}
    </ReactMarkdown>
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
                        onChange={(event) => setQuestion(event.target.value)}
                        placeholder="Ask about your study material…"
                        value={question}
                    />
                    <button className="primary-button" disabled={isSending} type="submit">
                        {isSending ? "Thinking…" : "Ask"}
                    </button>
                </form>
            </section>
        </main>
    );
}

export default StudyWorkspace;
