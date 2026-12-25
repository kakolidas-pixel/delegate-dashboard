/**
 * Three clocks. Conference time is the server's own clock. Simulation time is
 * fictional and stored here. A submission deadline is a conference time, frozen
 * while the crisis is suspended. Nothing ticks on the server.
 */
export type SimClock = { simTime: number; simAnchor: number; simRate: number; simRunning: boolean };

export const simulationTime = (c: SimClock, now: number) => (c.simRunning ? Math.round(c.simTime + (now - c.simAnchor) * c.simRate) : c.simTime);

/** Stops the clock at what it shows. */
export const pauseSim = (c: SimClock, now: number): SimClock => ({ ...c, simTime: simulationTime(c, now), simAnchor: now, simRunning: false });
export const startSim = (c: SimClock, now: number): SimClock => ({ ...c, simTime: simulationTime(c, now), simAnchor: now, simRunning: true });

export type Deadline = { deadline: number | null; remaining: number | null };

export const freezeDeadline = (d: Deadline, now: number): Deadline =>
  d.deadline === null ? d : { deadline: null, remaining: Math.max(0, d.deadline - now) };
export const thawDeadline = (d: Deadline, now: number): Deadline =>
  d.remaining === null ? d : { deadline: now + d.remaining, remaining: null };
export const lapsed = (d: Deadline, now: number) => d.deadline !== null && now >= d.deadline;
