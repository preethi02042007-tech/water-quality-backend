// Error with an HTTP status code, caught by the global error handler
class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}
module.exports = AppError;
