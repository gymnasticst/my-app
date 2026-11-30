export class ToolError extends Error {
  readonly code: string;
  constructor(message: string, code = "TOOL_ERROR") {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}

export class PermissionDeniedError extends ToolError {
  constructor(message: string) {
    super(message, "PERMISSION_DENIED");
    this.name = "PermissionDeniedError";
  }
}
