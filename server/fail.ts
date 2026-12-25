// Fehler, deren Text der Besucher sehen darf.
export class Fail extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
