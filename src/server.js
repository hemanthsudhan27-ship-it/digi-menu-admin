require('dotenv').config();
const app = require('./app');
const { connectDB } = require('./config/db');

const PORT = process.env.PORT || 5001;

connectDB();

app.listen(PORT, () => {
  console.log(`[SuperAdmin] Developer Control Plane running on port ${PORT}`);
  console.log(`[SuperAdmin] Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`[SuperAdmin] Connected Backend: ${process.env.BACKEND_URL || 'http://localhost:5000'}`);
});
