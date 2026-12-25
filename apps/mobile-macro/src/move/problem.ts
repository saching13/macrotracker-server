import type { Unfinished } from '../sync/use-finished-sync';

/** Why the move stopped, in words for the person: what's wrong (`title`) and what to do (`message`). */
export class MoveProblem extends Error {
  constructor(
    readonly title: string,
    message: string,
  ) {
    super(message);
    this.name = 'MoveProblem';
  }
}

/** Why the check had no finished sync to go by. */
export function syncProblem(why: Unfinished, detail: string | null): MoveProblem {
  switch (why) {
    case 'offline':
      return new MoveProblem(
        'Your Account Couldn’t Be Reached',
        'The check needs the latest from your server. Make sure this iPhone is online and the server is running, then choose the folder again.',
      );
    case 'error':
      return new MoveProblem(
        'Your Account Couldn’t Be Synced',
        `The check needs a finished sync${detail ? `: ${detail}` : ''}. Open Settings to see about it, then choose the folder again.`,
      );
    case 'not-ready':
      return new MoveProblem('Your Account Isn’t Ready Yet', 'Wait a moment, then choose the folder again.');
    case 'closed':
      return new MoveProblem('Stopped', 'The screen was closed.');
  }
}
