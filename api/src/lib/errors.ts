export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
export const badRequest = (m = "Ogiltig begäran", fields?: Record<string, string>) => new ApiError(400, "bad_request", m, fields);
export const unauthorized = (m = "Du måste logga in") => new ApiError(401, "unauthorized", m);
export const notFound = (what = "Resource") => new ApiError(404, "not_found", `${what} hittades inte`);
export const conflict = (m: string, code = "conflict") => new ApiError(409, code, m);
export const unprocessable = (m: string, fields?: Record<string, string>, code = "validation_error") =>
  new ApiError(422, code, m, fields);
