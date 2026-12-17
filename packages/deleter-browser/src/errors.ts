/** The error the protocol validators throw; `code` is stable and safe to show or log. */
export class ProtocolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
