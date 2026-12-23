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
