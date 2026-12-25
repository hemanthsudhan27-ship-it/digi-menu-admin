const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const errorHandler = require('./middlewares/errorHandler');

const authRoutes = require('./routes/authRoutes');
const storeRoutes = require('./routes/storeRoutes');
const ownerRoutes = require('./routes/ownerRoutes');
const dbRoutes = require('./routes/dbRoutes');
const controlRoutes = require('./routes/controlRoutes');

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
      },
    },
  })
);
app.use(
  cors({
    origin: process.env.NODE_ENV !== 'production' ? true : (process.env.FRONTEND_URL || 'http://localhost:3000'),
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve Super Admin UI
app.use(express.static(path.join(__dirname, '..', 'public')));

// Root / Health Check
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    service: 'superadmin-control-plane',
    message: 'DigiMenu Super Admin & Enterprise Control Plane is running',
  });
});

// Super Admin API Mounts
app.use('/api/superadmin/auth', authRoutes);
app.use('/api/superadmin/stores', storeRoutes);
app.use('/api/superadmin/owners', ownerRoutes);
app.use('/api/superadmin/db', dbRoutes);
app.use('/api/superadmin/controls', controlRoutes);

// 404 Handler for API routes
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.originalUrl}` });
});

// Fallback to Super Admin UI
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use(errorHandler);

module.exports = app;
