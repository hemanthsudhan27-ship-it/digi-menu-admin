const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

const connectDB = async () => {
  try {
    await prisma.$connect();
    console.log('[SuperAdmin DB] PostgreSQL (Neon) connected via Prisma');
  } catch (error) {
    console.error(`[SuperAdmin DB Error] PostgreSQL connection failed: ${error.message}`);
  }
};

module.exports = { prisma, connectDB };
