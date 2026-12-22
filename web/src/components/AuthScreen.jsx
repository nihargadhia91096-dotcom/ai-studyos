import { SignInButton } from "@clerk/react";

function AuthScreen() {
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

export default AuthScreen;
