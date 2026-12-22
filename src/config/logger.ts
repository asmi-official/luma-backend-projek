import winston from 'winston';
import path from 'path';

const logDir = path.resolve('logs');

const { combine, timestamp, printf, colorize, errors } = winston.format;

const logFormat = printf(({ level, message, timestamp: ts, stack }) => {
  return stack
    ? `[${ts}] ${level}: ${message}\n${stack}`
    : `[${ts}] ${level}: ${message}`;
});

const logger = winston.createLogger({
  level: 'http',
  format: combine(
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    errors({ stack: true }),
    logFormat
  ),
  transports: [
    // semua log (info ke atas) masuk combined.log
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log'),
    }),
    // hanya error masuk error.log
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
    }),
  ],
});

// tampilkan ke terminal: berwarna saat development, polos di server (container Docker: dibaca lewat
// docker logs / Dozzle, yang tidak menampilkan kode warna)
if (process.env.NODE_ENV !== 'production') {
  logger.add(
    new winston.transports.Console({
      format: combine(
        colorize(),
        timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        errors({ stack: true }),
        logFormat
      ),
    })
  );
} else {
  logger.add(new winston.transports.Console());
}

export default logger;
