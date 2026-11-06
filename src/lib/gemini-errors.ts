export type PublicGeminiErrorCode =
  | "GEMINI_NOT_CONFIGURED"
  | "GEMINI_INVALID_RESPONSE"
  | "GEMINI_AUTHENTICATION_FAILED"
  | "GEMINI_BILLING_REQUIRED"
  | "GEMINI_RATE_LIMITED"
  | "GEMINI_UNAVAILABLE"
  | "GEMINI_REQUEST_FAILED"
  | "GEMINI_REQUEST_TIMED_OUT";

export type PublicGeminiError = {
  code: PublicGeminiErrorCode;
  message: string;
  status: number;
};

export class GeminiConfigurationError extends Error {
  constructor() {
    super("Set GEMINI_API_KEY in the server environment.");
    this.name = "GeminiConfigurationError";
  }
}

export class GeminiProviderError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("Gemini returned an unsuccessful response.");
    this.name = "GeminiProviderError";
    this.status = status;
  }
}

export class GeminiInvalidResponseError extends Error {
  constructor() {
    super("Gemini returned an invalid structured response.");
    this.name = "GeminiInvalidResponseError";
  }
}

export function toPublicGeminiError(error: unknown): PublicGeminiError {
  if (error instanceof GeminiInvalidResponseError) {
    return {
      code: "GEMINI_INVALID_RESPONSE",
      message: "Gemini returned questions in an unusable format. Try generating them again.",
      status: 502,
    };
  }
  if (error instanceof GeminiConfigurationError) {
    return {
      code: "GEMINI_NOT_CONFIGURED",
      message: "Gemini is not configured. Set GEMINI_API_KEY on the server.",
      status: 503,
    };
  }

  if (error instanceof GeminiProviderError) {
    if (error.status === 402) {
      return {
        code: "GEMINI_BILLING_REQUIRED",
        message: "The site's AI service has no available credits. Contact the site owner.",
        status: 503,
      };
    }

    if (error.status === 401 || error.status === 403) {
      return {
        code: "GEMINI_AUTHENTICATION_FAILED",
        message: "Gemini rejected the configured API key.",
        status: 502,
      };
    }

    if (error.status === 429) {
      return {
        code: "GEMINI_RATE_LIMITED",
        message: "Gemini's request limit was reached. Try again later.",
        status: 503,
      };
    }

    if (error.status >= 500) {
      return {
        code: "GEMINI_UNAVAILABLE",
        message: "Gemini is temporarily unavailable. Try again later.",
        status: 503,
      };
    }
  }

  if (error instanceof Error && error.name === "TimeoutError") {
    return {
      code: "GEMINI_REQUEST_TIMED_OUT",
      message: "The Gemini request timed out. Try again later.",
      status: 504,
    };
  }

  return {
    code: "GEMINI_REQUEST_FAILED",
    message: "The Gemini request failed. Check the server configuration and try again.",
    status: 502,
  };
}

export function toPublicGradingError(error: unknown): PublicGeminiError {
  const publicError = toPublicGeminiError(error);
  const messages: Record<PublicGeminiErrorCode, string> = {
    GEMINI_NOT_CONFIGURED: "Grading is unavailable because Gemini is not configured on the server.",
    GEMINI_INVALID_RESPONSE: "A grading result could not be read. Your answer is saved; try grading it again.",
    GEMINI_AUTHENTICATION_FAILED: "Grading could not connect to Gemini. Check the server configuration.",
    GEMINI_BILLING_REQUIRED: "Grading is unavailable because the site's AI service has no available credits. Contact the site owner.",
    GEMINI_RATE_LIMITED: "Gemini's request limit was reached. Try grading again later.",
    GEMINI_UNAVAILABLE: "Gemini is temporarily unavailable. Try grading again later.",
    GEMINI_REQUEST_FAILED: "Grading could not be completed. Try again.",
    GEMINI_REQUEST_TIMED_OUT: "Grading took too long. Try again.",
  };
  return { ...publicError, message: messages[publicError.code] };
}

export function toPublicGuideError(error: unknown): PublicGeminiError {
  const publicError = toPublicGeminiError(error);
  const messages: Record<PublicGeminiErrorCode, string> = {
    GEMINI_NOT_CONFIGURED: "Guide generation is unavailable because Gemini is not configured on the server.",
    GEMINI_INVALID_RESPONSE: "The section guide could not be validated. Try generating it again.",
    GEMINI_AUTHENTICATION_FAILED: "Guide generation could not connect to Gemini. Check the server configuration.",
    GEMINI_BILLING_REQUIRED: "Guide generation is unavailable because the site's AI service has no available credits. Contact the site owner.",
    GEMINI_RATE_LIMITED: "Gemini's request limit was reached. Try generating the guide again later.",
    GEMINI_UNAVAILABLE: "Gemini is temporarily unavailable. Try generating the guide again later.",
    GEMINI_REQUEST_FAILED: "The guide could not be generated. Try again.",
    GEMINI_REQUEST_TIMED_OUT: "Guide generation took too long. Try again.",
  };
  return { ...publicError, message: messages[publicError.code] };
}

export function toPublicReaderQuestionError(error: unknown): PublicGeminiError {
  const publicError = toPublicGeminiError(error);
  const messages: Record<PublicGeminiErrorCode, string> = {
    GEMINI_NOT_CONFIGURED: "Questions are unavailable because Gemini is not configured on the server.",
    GEMINI_INVALID_RESPONSE: "The answer could not be checked against the section. Try again.",
    GEMINI_AUTHENTICATION_FAILED: "Questions could not connect to Gemini. Check the server configuration.",
    GEMINI_BILLING_REQUIRED: "Questions are unavailable because the site's AI service has no available credits. Contact the site owner.",
    GEMINI_RATE_LIMITED: "Gemini's request limit was reached. Try asking again later.",
    GEMINI_UNAVAILABLE: "Gemini is temporarily unavailable. Try asking again later.",
    GEMINI_REQUEST_FAILED: "Your question could not be answered. Try again.",
    GEMINI_REQUEST_TIMED_OUT: "The answer took too long. Try again.",
  };
  return { ...publicError, message: messages[publicError.code] };
}

export function toPublicOrientationError(error: unknown): PublicGeminiError {
  const publicError = toPublicGeminiError(error);
  const messages: Record<PublicGeminiErrorCode, string> = {
    GEMINI_NOT_CONFIGURED: "The orientation is unavailable because Gemini is not configured on the server.",
    GEMINI_INVALID_RESPONSE: "The orientation could not be checked against the paper. Try again.",
    GEMINI_AUTHENTICATION_FAILED: "The orientation could not connect to Gemini. Check the server configuration.",
    GEMINI_BILLING_REQUIRED: "The orientation is unavailable because the site's AI service has no available credits. Contact the site owner.",
    GEMINI_RATE_LIMITED: "Gemini's request limit was reached. Try again later.",
    GEMINI_UNAVAILABLE: "Gemini is temporarily unavailable. Try again later.",
    GEMINI_REQUEST_FAILED: "The orientation could not be prepared. Try again.",
    GEMINI_REQUEST_TIMED_OUT: "The orientation took too long. Try again.",
  };
  return { ...publicError, message: messages[publicError.code] };
}
