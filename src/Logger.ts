const write = (level: string, message: string) =>
  console.log(`${new Date().toISOString()} ${level} ${message}`);

export const logger = {
  info: (message: string) => write("INFO", message),
  warn: (message: string) => write("WARN", message),
  error: (message: string, error?: unknown) =>
    write(
      "ERROR",
      error === undefined
        ? message
        : `${message}: ${error instanceof Error ? error.stack : String(error)}`,
    ),
};
