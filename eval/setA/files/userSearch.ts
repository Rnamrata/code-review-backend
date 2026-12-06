interface UserSummary {
    id: number;
    name: string;
    team: string;
    email: string;
}

interface SearchState {
    query: string;
    results: UserSummary[];
    loading: boolean;
}

const state: SearchState = { query: '', results: [], loading: false };

export async function searchUsers(query: string): Promise<UserSummary[]> {
    const response = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(5000) });
    const body = (await response.json()) as { users: UserSummary[] };
    return body.users;
}

function renderResults(container: HTMLElement): void {
    if (state.results.length === 0) {
        container.textContent = `No users match "${state.query}"`;
        return;
    }
    const rows = state.results.map((user) => `<li><strong>${user.name}</strong> (${user.team})</li>`).join('');
    container.innerHTML = `<p>Results for ${state.query}</p><ul>${rows}</ul>`;
}

export function bindSearch(input: HTMLInputElement, container: HTMLElement): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            state.query = input.value.trim();
            if (state.query.length < 2) {
                container.textContent = '';
                return;
            }
            state.loading = true;
            try {
                state.results = await searchUsers(state.query);
            } catch {
                state.results = [];
            } finally {
                state.loading = false;
            }
            renderResults(container);
        }, 250);
    });
}

export function resultCount(): number {
    return state.results.length;
}
