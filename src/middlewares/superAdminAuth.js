const jwt = require('jsonwebtoken');
const { prisma } = require('../config/db');

/**
 * Protects all Super Admin / Developer endpoints.
 * Accepts either:
 *  1. `x-dev-key` header matching SUPERADMIN_DEV_KEY (developer master access)
 *  2. Bearer JWT signed with SUPERADMIN_JWT_SECRET belonging to an Admin record with role === 'superadmin'
 */
const protectSuperAdmin = async (req, res, next) => {
  try {
    const devKeyHeader = req.headers['x-dev-key'];
    const configuredDevKey = process.env.SUPERADMIN_DEV_KEY;

    if (configuredDevKey && devKeyHeader && devKeyHeader === configuredDevKey) {
      req.superAdmin = {
        id: 'developer-key-access',
        name: 'Developer Master Key',
        email: 'developer@digimenu.local',
        role: 'superadmin',
        authType: 'dev_key',
      };
      return next();
    }

    let token;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Super Admin authorization required (provide Bearer token or x-dev-key header)',
      });
    }

    const secret = process.env.SUPERADMIN_JWT_SECRET || 'superadmin_dev_jwt_secret_key_digi_menu_2026';
    const decoded = jwt.verify(token, secret);

    if (decoded.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Developer / Super Admin role required',
      });
    }

    const user = await prisma.admin.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user || user.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Account does not hold superadmin privileges',
      });
    }

    req.superAdmin = { ...user, authType: 'jwt' };
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized for Super Admin access',
      error: error.message,
    });
  }
};

module.exports = { protectSuperAdmin };
