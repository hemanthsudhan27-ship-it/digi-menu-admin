const bcrypt = require('bcryptjs');
const { prisma } = require('../config/db');
const { provisionStoreDefaults, slugify } = require('./storeController');

// @desc    List all restaurant owners / staff / superadmin accounts with assigned store
// @route   GET /api/superadmin/owners
exports.getOwners = async (req, res, next) => {
  try {
    const owners = await prisma.admin.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        storeId: true,
        store: {
          select: { id: true, name: true, slug: true, isActive: true, plan: true },
        },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({ success: true, count: owners.length, data: owners });
  } catch (error) {
    next(error);
  }
};

// @desc    Assign a new store owner (or staff/superadmin).
//          For role === 'admin', links to storeId OR auto-creates & provisions a new Store with all admin features.
// @route   POST /api/superadmin/owners
exports.createOwner = async (req, res, next) => {
  try {
    const { name, email, password, role, storeId, store: storePayload } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'name, email, and password are required' });
    }

    const allowedRoles = ['admin', 'kitchen', 'server', 'staff', 'superadmin'];
    const targetRole = role || 'admin';
    if (!allowedRoles.includes(targetRole)) {
      return res.status(400).json({
        success: false,
        message: `Invalid role. Allowed: ${allowedRoles.join(', ')}`,
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return res.status(400).json({ success: false, message: 'Account with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));

    const created = await prisma.$transaction(async (tx) => {
      let resolvedStoreId = storeId || null;

      if (targetRole !== 'superadmin') {
        if (resolvedStoreId) {
          const foundStore = await tx.store.findUnique({ where: { id: resolvedStoreId } });
          if (!foundStore) {
            throw Object.assign(new Error('Assigned storeId not found'), { statusCode: 404 });
          }
        } else {
          // Auto-create and provision a full store for the new owner so they get all admin features immediately
          const newStoreName = storePayload?.name?.trim() || `${name.trim()}'s Cafe`;
          const baseSlug = slugify(storePayload?.slug || newStoreName);
          let uniqueSlug = baseSlug;
          const clash = await tx.store.findUnique({ where: { slug: uniqueSlug } });
          if (clash) {
            uniqueSlug = `${baseSlug}-${Date.now().toString(36).slice(-4)}`;
          }

          const newStore = await tx.store.create({
            data: {
              name: newStoreName,
              slug: uniqueSlug,
              address: storePayload?.address || null,
              phone: storePayload?.phone || null,
              plan: storePayload?.plan || 'standard',
              isActive: true,
            },
          });

          await provisionStoreDefaults(tx, newStore.id, storePayload?.initialTables ?? 4);
          resolvedStoreId = newStore.id;
        }
      }

      return tx.admin.create({
        data: {
          name: name.trim(),
          email: normalizedEmail,
          password: hashedPassword,
          role: targetRole,
          storeId: targetRole === 'superadmin' ? null : resolvedStoreId,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          storeId: true,
          store: {
            select: { id: true, name: true, slug: true, isActive: true, plan: true },
          },
          createdAt: true,
          updatedAt: true,
        },
      });
    }, { timeout: 15000 });

    res.status(201).json({
      success: true,
      message: targetRole === 'superadmin'
        ? 'SuperAdmin created'
        : 'Store owner assigned with full admin capabilities',
      data: created,
    });
  } catch (error) {
    if (error.statusCode) {
      res.status(error.statusCode);
    }
    next(error);
  }
};

// @desc    Update restaurant owner info, assigned store, role, or reset password
// @route   PUT /api/superadmin/owners/:id
exports.updateOwner = async (req, res, next) => {
  try {
    const { name, email, password, role, storeId } = req.body;
    const updateData = {};

    if (name !== undefined) updateData.name = name.trim();
    if (email !== undefined) updateData.email = email.toLowerCase().trim();
    if (storeId !== undefined) updateData.storeId = storeId || null;
    if (role !== undefined) {
      const allowedRoles = ['admin', 'kitchen', 'server', 'staff', 'superadmin'];
      if (!allowedRoles.includes(role)) {
        return res.status(400).json({ success: false, message: `Invalid role. Allowed: ${allowedRoles.join(', ')}` });
      }
      updateData.role = role;
    }
    if (password) {
      updateData.password = await bcrypt.hash(password, await bcrypt.genSalt(10));
    }

    const owner = await prisma.admin.update({
      where: { id: req.params.id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        storeId: true,
        store: {
          select: { id: true, name: true, slug: true, isActive: true, plan: true },
        },
        createdAt: true,
        updatedAt: true,
      },
    });

    res.status(200).json({ success: true, data: owner });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a restaurant owner account
// @route   DELETE /api/superadmin/owners/:id
exports.deleteOwner = async (req, res, next) => {
  try {
    if (req.superAdmin && req.superAdmin.id === req.params.id) {
      return res.status(400).json({ success: false, message: 'Cannot delete the currently authenticated superadmin' });
    }

    await prisma.admin.delete({ where: { id: req.params.id } });
    res.status(200).json({ success: true, message: 'Account deleted successfully' });
  } catch (error) {
    next(error);
  }
};
