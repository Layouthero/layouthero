// D15: provider requests never follow redirects. A redirect could move the
// request (and its body/credentials) outside the allowlisted endpoint scope.
import { ProviderError, ProviderErrorCode } from "./errors";

export function isRedirectResponse(response: Response): boolean {
  return (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  );
}

export function assertNoRedirect(
  response: Response,
  requestUrl: string,
  code: ProviderErrorCode = ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
): void {
  if (!isRedirectResponse(response)) return;
  throw new ProviderError(
    code,
    `Redirect blocked: endpoint responded with status ${response.status}; redirects are not followed and the request body was not resent.`,
    { details: { status: response.status, url: requestUrl } },
  );
}
