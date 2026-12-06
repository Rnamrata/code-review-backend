export interface Shift {
    id: string;
    staffId: string;
    start: Date;
    end: Date;
    cancelled: boolean;
}

export interface Notifier {
    send(staffId: string, message: string): Promise<void>;
}

const hours = (shift: Shift): number => (shift.end.getTime() - shift.start.getTime()) / 3_600_000;

export function dropCancelled(shifts: Shift[]): Shift[] {
    for (let i = 0; i < shifts.length; i++) {
        if (shifts[i].cancelled) {
            shifts.splice(i, 1);
        }
    }
    return shifts;
}

export function earliestFirst(shifts: Shift[]): Shift[] {
    return shifts.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export function weeklyHours(shifts: Shift[]): Map<string, number> {
    const totals = new Map<string, number>();
    for (const shift of shifts) {
        if (shift.cancelled) continue;
        totals.set(shift.staffId, (totals.get(shift.staffId) ?? 0) + hours(shift));
    }
    return totals;
}

export function overtime(shifts: Shift[], limit = 40): string[] {
    return [...weeklyHours(shifts)].filter(([, total]) => total > limit).map(([staffId]) => staffId);
}

export async function publish(shifts: Shift[], notifier: Notifier): Promise<number> {
    const plan = earliestFirst(dropCancelled(shifts));
    for (const shift of plan) {
        notifier.send(shift.staffId, `You work ${shift.start.toISOString()} to ${shift.end.toISOString()}`);
    }
    return plan.length;
}
