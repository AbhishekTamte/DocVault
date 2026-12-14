// The only file you need to edit after deploying to AWS.
export const CONFIG = Object.freeze({
  APP_NAME: "DocVault",
  // Invoke URL of your API Gateway HTTP API, without a trailing slash.
  API_BASE_URL: "https://5xpjc6pihk.execute-api.eu-north-1.amazonaws.com",
  // true  = sample data kept in this browser's localStorage (no AWS calls)
  // false = every operation uses the AWS backend above (no fallback)
  DEMO_MODE: false,
  MAX_FILE_SIZE: 10 * 1024 * 1024,
});
