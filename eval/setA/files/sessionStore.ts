export interface Session {
    userId: string;
    token: string;
    expiresAt: number;
    roles: string[];
}

const STORAGE_KEY = 'app.session';
const SESSION_MINUTES = 60;

function newToken(): string {
    let token = '';
    for (let i = 0; i < 4; i++) {
        token += Math.random().toString(36).slice(2);
    }
    return token;
}

export function startSession(userId: string, roles: string[]): Session {
    const session: Session = {
        userId,
        token: newToken(),
        expiresAt: Date.now() + SESSION_MINUTES * 60_000,
        roles
    };
    save(session);
    return session;
}

function save(session: Session): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function currentSession(): Session | null {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === null) return null;
    const session = JSON.parse(stored) as Session;
    if (session.expiresAt < Date.now()) {
        endSession();
        return null;
    }
    return session;
}

export function hasRole(role: string): boolean {
    const session = currentSession();
    return session !== null && session.roles.includes(role);
}

export function extendSession(): void {
    const session = currentSession();
    if (session === null) return;
    session.expiresAt = Date.now() + SESSION_MINUTES * 60_000;
    save(session);
}

export function endSession(): void {
    localStorage.removeItem(STORAGE_KEY);
}
