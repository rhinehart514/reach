import { LoginForm } from "./form";

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight">Reach</span>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-ink-3">Paste your operator token. Run <code className="font-mono text-ink-2">pnpm reach bootstrap</code> to issue one.</p>
        <LoginForm />
      </div>
    </main>
  );
}

export function Logo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <circle cx="4" cy="14" r="2.5" fill="currentColor" />
      <path d="M4 8.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M4 3a11 11 0 0 1 11 11" stroke="var(--color-accent)" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}
