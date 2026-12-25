const errorHandler = (err, req, res, next) => {
  console.error(`[SuperAdmin Error]: ${err.stack || err.message}`);

  let statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  let message = err.message || 'Internal Server Error';

  if (err.code === 'P2002') {
    statusCode = 400;
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : err.meta?.target || 'field';
    message = `Duplicate value for unique constraint: ${target}`;
  } else if (err.code === 'P2025') {
    statusCode = 404;
    message = 'Requested record was not found';
  }

  res.status(statusCode).json({
    success: false,
    message,
    stack: process.env.NODE_ENV === 'production' ? null : err.stack,
  });
};

module.exports = errorHandler;
