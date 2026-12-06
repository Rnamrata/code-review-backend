export interface Forecast {
    city: string;
    day: string;
    highC: number;
    lowC: number;
    summary: string;
}

export class WeatherError extends Error {
    constructor(message: string, readonly status?: number) {
        super(message);
        this.name = 'WeatherError';
    }
}

const BASE_URL = 'https://weather.example.com/v2';
const TIMEOUT_MS = 4000;

function isForecast(value: unknown): value is Forecast {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    return typeof v.city === 'string' && typeof v.day === 'string' && typeof v.highC === 'number' && typeof v.lowC === 'number';
}

export async function fetchForecast(city: string, days = 3): Promise<Forecast[]> {
    const url = `${BASE_URL}/forecast?city=${encodeURIComponent(city)}&days=${days}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
        throw new WeatherError(`Forecast for ${city} failed`, response.status);
    }
    const body: unknown = await response.json();
    if (!Array.isArray(body) || !body.every(isForecast)) {
        throw new WeatherError(`Unexpected forecast format for ${city}`);
    }
    return body;
}

export async function fetchWithRetry(city: string, attempts = 3): Promise<Forecast[]> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await fetchForecast(city);
        } catch (error) {
            lastError = error;
            if (error instanceof WeatherError && error.status !== undefined && error.status < 500) break;
            await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
        }
    }
    throw lastError;
}

export function warmestDay(forecasts: Forecast[]): Forecast | undefined {
    return forecasts.reduce<Forecast | undefined>((best, f) => (best === undefined || f.highC > best.highC ? f : best), undefined);
}
