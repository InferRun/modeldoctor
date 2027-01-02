import { describe, expect, it } from "vitest";
import { ErrorCodes } from "./errors.js";

describe("ErrorCodes", () => {
  it("includes the 8 Phase-1/2 baseline codes", () => {
    expect(ErrorCodes.VALIDATION_FAILED).toBe("VALIDATION_FAILED");
    expect(ErrorCodes.BAD_REQUEST).toBe("BAD_REQUEST");
    expect(ErrorCodes.UNAUTHORIZED).toBe("UNAUTHORIZED");
    expect(ErrorCodes.FORBIDDEN).toBe("FORBIDDEN");
    expect(ErrorCodes.NOT_FOUND).toBe("NOT_FOUND");
    expect(ErrorCodes.CONFLICT).toBe("CONFLICT");
    expect(ErrorCodes.TOO_MANY_REQUESTS).toBe("TOO_MANY_REQUESTS");
    expect(ErrorCodes.INTERNAL_SERVER_ERROR).toBe("INTERNAL_SERVER_ERROR");
  });
});
