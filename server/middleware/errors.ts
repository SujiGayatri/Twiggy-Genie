import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors.js';

export const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ code: error.code, message: error.message });
  } else if (error instanceof ZodError) {
    res.status(400).json({ code: 'INVALID_INPUT', message: 'Check the supplied fields.', fields: error.issues.map(issue => issue.path.join('.')) });
  } else if (error instanceof SyntaxError && 'status' in error) {
    res.status(400).json({ code: 'INVALID_JSON', message: 'Request body must contain valid JSON.' });
  } else if (error?.status === 413) {
    res.status(413).json({ code: 'BODY_TOO_LARGE', message: 'Request body is too large.' });
  } else {
    res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Something went wrong. Try again.' });
  }
};
