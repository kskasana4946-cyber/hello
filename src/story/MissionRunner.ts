import type { Chapter, CheckpointSpawn, Goal, Line, Step, StoryHost } from './types';

interface Frame {
  steps: Step[];
  i: number;
}

/** UI callbacks the runner needs; implemented by Game/HUD. */
export interface RunnerUI {
  setObjective(text: string | null, timer?: number | null): void;
  hint(text: string | null): void;
  setMarker(pos: { x: number; z: number } | null, label?: string): void;
  /** Target car tag to highlight instead of a fixed point. */
  setCarMarker(tag: string | null): void;
  dialogue(lines: Line[], mode: 'talk' | 'radio', onDone: () => void): void;
  title(title: string, sub: string | undefined, seconds: number): void;
  failed(reason: string): void;
  restoreCheckpoint(spawn: CheckpointSpawn): void;
  checkpointReached(): void;
  objectiveComplete(): void;
}

/**
 * Runs a chapter's step list frame by frame. Supports branches, checkpoints (with a serialisable
 * path so saves can resume mid-chapter), timed objectives and retry on failure.
 */
export class MissionRunner {
  chapter: Chapter | null = null;
  private frames: Frame[] = [];
  private current: Step | null = null;
  private timer = 0;
  private waiting = false;
  private checkpoint: { frames: Frame[]; spawn: CheckpointSpawn; id: string } | null = null;
  private failTimer = -1;
  /** True while a blocking ("talk") conversation is on screen. */
  inConversation = false;
  /** Set when the player is in range of an interact goal. */
  interactPrompt: string | null = null;
  private interactRequested = false;

  constructor(private host: StoryHost, private ui: RunnerUI) {}

  get active() {
    return !!this.chapter;
  }

  /** Debug view of the current step. */
  get debug() {
    return { step: this.current?.kind ?? null, timer: +this.timer.toFixed(2), frames: this.frames.map((f) => f.i), failTimer: this.failTimer, waiting: this.waiting };
  }

  get checkpointId() {
    return this.checkpoint?.id ?? null;
  }

  /** Serialisable position: indices of each frame at the last checkpoint. */
  get checkpointPath(): number[] | null {
    return this.checkpoint ? this.checkpoint.frames.map((f) => f.i) : null;
  }

  start(chapter: Chapter, resumePath?: number[] | null) {
    this.chapter = chapter;
    this.current = null;
    this.waiting = false;
    this.failTimer = -1;
    this.frames = [{ steps: chapter.steps, i: 0 }];
    this.checkpoint = null;
    if (resumePath && resumePath.length) {
      // Rebuild frames by replaying the branch decisions along the path.
      const frames: Frame[] = [];
      let steps = chapter.steps;
      for (let k = 0; k < resumePath.length; k++) {
        frames.push({ steps, i: resumePath[k] });
        if (k < resumePath.length - 1) {
          const b = steps[resumePath[k] - 1];
          if (!b || b.kind !== 'branch') break;
          steps = b.when(this.host) ? b.then : b.else ?? [];
        }
      }
      this.frames = frames;
      // The step just before the top index is the checkpoint itself.
      const top = frames[frames.length - 1];
      const cp = top.steps[top.i - 1];
      if (cp && cp.kind === 'checkpoint') {
        this.checkpoint = { frames: this.cloneFrames(), spawn: cp.spawn, id: cp.id };
        this.ui.restoreCheckpoint(cp.spawn);
      }
    }
  }

  stop() {
    this.chapter = null;
    this.current = null;
    this.ui.setObjective(null);
    this.ui.hint(null);
    this.ui.setMarker(null);
    this.ui.setCarMarker(null);
    this.interactPrompt = null;
  }

  private cloneFrames() {
    return this.frames.map((f) => ({ steps: f.steps, i: f.i }));
  }

  requestInteract() {
    this.interactRequested = true;
  }

  fail(reason: string) {
    if (!this.chapter || this.failTimer >= 0) return;
    this.current = null;
    this.waiting = false;
    this.ui.setObjective(null);
    this.ui.setMarker(null);
    this.ui.setCarMarker(null);
    this.interactPrompt = null;
    this.ui.failed(reason);
    this.failTimer = 3.2;
  }

  private nextStep(): Step | null {
    while (this.frames.length) {
      const top = this.frames[this.frames.length - 1];
      if (top.i < top.steps.length) return top.steps[top.i++];
      this.frames.pop();
    }
    return null;
  }

  private begin(step: Step): boolean {
    // Returns true if the step completes instantly.
    const h = this.host;
    switch (step.kind) {
      case 'do':
        step.run(h);
        return true;
      case 'branch': {
        const steps = step.when(h) ? step.then : step.else ?? [];
        this.frames.push({ steps, i: 0 });
        return true;
      }
      case 'checkpoint':
        this.checkpoint = { frames: this.cloneFrames(), spawn: step.spawn, id: step.id };
        this.ui.checkpointReached();
        return true;
      case 'title':
        this.ui.title(step.title, step.sub, step.seconds);
        this.timer = step.seconds;
        return false;
      case 'wait':
        this.timer = step.seconds;
        return false;
      case 'say':
        this.waiting = true;
        this.inConversation = (step.mode ?? 'talk') === 'talk';
        this.ui.dialogue(step.lines, step.mode ?? 'talk', () => {
          this.waiting = false;
          this.inConversation = false;
        });
        return false;
      case 'objective':
        this.timer = step.timeLimit ?? 0;
        this.ui.setObjective(step.text, step.timeLimit ?? null);
        this.ui.hint(step.hint ?? null);
        this.setGoalMarker(step.goal);
        this.interactRequested = false;
        return false;
    }
  }

  private setGoalMarker(goal: Goal) {
    this.ui.setCarMarker(null);
    this.ui.setMarker(null);
    if (goal.type === 'reach' || goal.type === 'interact') this.ui.setMarker({ x: goal.x, z: goal.z });
    else if (goal.type === 'enterVehicle') this.ui.setCarMarker(goal.tag);
    else if (goal.type === 'custom' && goal.marker) this.ui.setMarker(goal.marker);
  }

  private goalMet(goal: Goal): boolean {
    const h = this.host;
    const p = h.playerPos();
    switch (goal.type) {
      case 'reach': {
        const d = Math.hypot(p.x - goal.x, p.z - goal.z);
        if (d > goal.radius) return false;
        if (goal.mode === 'foot') return h.onFoot();
        if (goal.mode === 'vehicle') return !h.onFoot();
        return true;
      }
      case 'enterVehicle':
        return h.vehicleTag() === goal.tag;
      case 'interact': {
        const d = Math.hypot(p.x - goal.x, p.z - goal.z);
        const inRange = d < goal.radius && h.onFoot();
        this.interactPrompt = inRange ? goal.prompt : null;
        if (inRange && this.interactRequested) {
          this.interactPrompt = null;
          return true;
        }
        this.interactRequested = false;
        return false;
      }
      case 'loseWanted':
        return h.wantedStars() === 0;
      case 'custom':
        return goal.check(h);
    }
  }

  update(dt: number) {
    if (!this.chapter) return;
    if (this.failTimer >= 0) {
      this.failTimer -= dt;
      if (this.failTimer < 0 && this.checkpoint) {
        this.frames = this.checkpoint.frames.map((f) => ({ ...f }));
        this.ui.restoreCheckpoint(this.checkpoint.spawn);
      } else if (this.failTimer < 0) {
        this.start(this.chapter);
      }
      return;
    }

    for (let guard = 0; guard < 64; guard++) {
      if (!this.current) {
        const s = this.nextStep();
        if (!s) {
          this.stop();
          return;
        }
        this.current = s;
        if (this.begin(s)) {
          this.current = null;
          continue;
        }
      }
      const s = this.current!;
      let done = false;
      switch (s.kind) {
        case 'title':
        case 'wait':
          this.timer -= dt;
          done = this.timer <= 0;
          break;
        case 'say':
          done = !this.waiting;
          break;
        case 'objective':
          if (s.timeLimit) {
            this.timer -= dt;
            this.ui.setObjective(s.text, Math.max(0, this.timer));
            if (this.timer <= 0) {
              this.fail(s.failText ?? 'You ran out of time.');
              return;
            }
          }
          if (this.goalMet(s.goal)) {
            done = true;
            this.ui.setObjective(null);
            this.ui.setMarker(null);
            this.ui.setCarMarker(null);
            this.ui.objectiveComplete();
          }
          break;
        default:
          done = true;
      }
      if (!done) return;
      this.current = null;
    }
  }
}
