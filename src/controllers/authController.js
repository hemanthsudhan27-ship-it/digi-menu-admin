const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { prisma } = require('../config/db');

const generateSuperAdminToken = (user) => {
  const secret = process.env.SUPERADMIN_JWT_SECRET || 'superadmin_dev_jwt_secret_key_digi_menu_2026';
  return jwt.sign(
    { id: user.id, role: user.role },
    secret,
    { expiresIn: process.env.SUPERADMIN_JWT_EXPIRES_IN || '7d' }
  );
};

// @desc    Bootstrap or create a Super Admin (Developer) account
// @route   POST /api/superadmin/auth/setup
// @access  Requires x-dev-key OR allowed only when zero superadmin accounts exist
exports.setupSuperAdmin = async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'name, email, and password are required' });
    }

    const existingSuperAdmins = await prisma.admin.count({
      where: { role: 'superadmin' },
    });

    const devKeyHeader = req.headers['x-dev-key'];
    const hasValidDevKey = process.env.SUPERADMIN_DEV_KEY && devKeyHeader === process.env.SUPERADMIN_DEV_KEY;

    if (existingSuperAdmins > 0 && !hasValidDevKey) {
      return res.status(403).json({
        success: false,
        message: 'Super Admin already exists. Provide valid x-dev-key header to create another.',
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existingEmail = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (existingEmail) {
      return res.status(400).json({ success: false, message: 'Account with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));
    const user = await prisma.admin.create({
      data: {
        name: name.trim(),
        email: normalizedEmail,
        password: hashedPassword,
        role: 'superadmin',
      },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });

    const token = generateSuperAdminToken(user);
    res.status(201).json({ success: true, data: { ...user, token } });
  } catch (error) {
    next(error);
  }
};

// @desc    Login as Super Admin (Developer)
// @route   POST /api/superadmin/auth/login
// @access  Public (restricted strictly to role === 'superadmin')
exports.loginSuperAdmin = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email and password' });
    }

    const user = await prisma.admin.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (!user || user.role !== 'superadmin') {
      return res.status(401).json({ success: false, message: 'Invalid superadmin credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid superadmin credentials' });
    }

    const token = generateSuperAdminToken(user);
    res.status(200).json({
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        token,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current Super Admin / Developer identity
// @route   GET /api/superadmin/auth/me
// @access  Private (SuperAdmin / Dev Key)
exports.getMe = async (req, res) => {
  res.status(200).json({
    success: true,
    data: req.superAdmin,
  });
};
