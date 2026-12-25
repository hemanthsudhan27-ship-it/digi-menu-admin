const bcrypt = require('bcryptjs');
const { prisma } = require('../config/db');

const DEFAULT_CATEGORIES = ['Beverages', 'Starters', 'Main Course', 'Desserts', 'Snacks', 'Specials'];

function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `store-${Date.now()}`;
}

async function provisionStoreDefaults(tx, storeId, initialTablesCount = 4) {
  await tx.category.createMany({
    data: DEFAULT_CATEGORIES.map((name, i) => ({
      storeId,
      name,
      order: i + 1,
      isActive: true,
    })),
    skipDuplicates: true,
  });

  const count = Math.max(0, Math.min(50, Number(initialTablesCount) || 0));
  if (count > 0) {
    const tablesData = [];
    for (let t = 1; t <= count; t++) {
      tablesData.push({
        storeId,
        tableNo: t,
        capacity: t === 6 ? 8 : t % 2 === 0 ? 4 : 2,
        status: 'available',
      });
    }
    await tx.table.createMany({
      data: tablesData,
      skipDuplicates: true,
    });
  }
}

// @desc    List all enterprise stores with owner details & health metrics
// @route   GET /api/superadmin/stores
exports.getStores = async (req, res, next) => {
  try {
    const stores = await prisma.store.findMany({
      include: {
        admins: {
          select: { id: true, name: true, email: true, role: true, createdAt: true },
        },
        _count: {
          select: {
            categories: true,
            menuItems: true,
            tables: true,
            orders: true,
          },
        },
        orders: {
          select: { totalAmount: true, paymentStatus: true, status: true },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    const formatted = stores.map((store) => {
      const paidRevenue = store.orders
        .filter((o) => o.paymentStatus === 'paid')
        .reduce((sum, o) => sum + o.totalAmount, 0);
      const activeOrders = store.orders.filter(
        (o) => !['completed', 'cancelled'].includes(o.status)
      ).length;

      return {
        id: store.id,
        name: store.name,
        slug: store.slug,
        address: store.address,
        phone: store.phone,
        plan: store.plan,
        isActive: store.isActive,
        isDefault: store.isDefault,
        owners: store.admins,
        counts: store._count,
        metrics: {
          activeOrders,
          paidRevenue: Math.round(paidRevenue * 100) / 100,
        },
        createdAt: store.createdAt,
        updatedAt: store.updatedAt,
      };
    });

    res.status(200).json({ success: true, count: formatted.length, data: formatted });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single store details
// @route   GET /api/superadmin/stores/:id
exports.getStore = async (req, res, next) => {
  try {
    const store = await prisma.store.findUnique({
      where: { id: req.params.id },
      include: {
        admins: {
          select: { id: true, name: true, email: true, role: true, createdAt: true },
        },
        _count: {
          select: { categories: true, menuItems: true, tables: true, orders: true },
        },
      },
    });

    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }

    res.status(200).json({ success: true, data: store });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new enterprise store, optionally assign a new owner, & provision all default admin features
// @route   POST /api/superadmin/stores
exports.createStore = async (req, res, next) => {
  try {
    const { name, slug, address, phone, plan, initialTables = 4, owner } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Store name is required' });
    }

    const baseSlug = slugify(slug || name);
    const existingSlug = await prisma.store.findUnique({ where: { slug: baseSlug } });
    if (existingSlug) {
      return res.status(400).json({ success: false, message: `Store slug "${baseSlug}" already exists` });
    }

    if (owner) {
      if (!owner.name || !owner.email || !owner.password) {
        return res.status(400).json({
          success: false,
          message: 'When assigning an owner inline, owner.name, owner.email, and owner.password are required',
        });
      }
      const existingEmail = await prisma.admin.findUnique({
        where: { email: owner.email.toLowerCase().trim() },
      });
      if (existingEmail) {
        return res.status(400).json({ success: false, message: 'Owner email already exists' });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          name: name.trim(),
          slug: baseSlug,
          address: address || null,
          phone: phone || null,
          plan: plan || 'standard',
          isActive: true,
        },
      });

      await provisionStoreDefaults(tx, store.id, initialTables);

      let assignedOwner = null;
      if (owner) {
        const hashedPassword = await bcrypt.hash(owner.password, await bcrypt.genSalt(10));
        assignedOwner = await tx.admin.create({
          data: {
            name: owner.name.trim(),
            email: owner.email.toLowerCase().trim(),
            password: hashedPassword,
            role: 'admin',
            storeId: store.id,
          },
          select: { id: true, name: true, email: true, role: true, storeId: true, createdAt: true },
        });
      }

      return { store, assignedOwner };
    }, { timeout: 15000 });

    res.status(201).json({
      success: true,
      message: 'Store created and provisioned with full admin capabilities',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update store details, plan, or active/suspended status
// @route   PUT /api/superadmin/stores/:id
exports.updateStore = async (req, res, next) => {
  try {
    const { name, slug, address, phone, plan, isActive } = req.body;
    const data = {};

    if (name !== undefined) data.name = name.trim();
    if (slug !== undefined) data.slug = slugify(slug);
    if (address !== undefined) data.address = address;
    if (phone !== undefined) data.phone = phone;
    if (plan !== undefined) data.plan = plan;
    if (isActive !== undefined) data.isActive = Boolean(isActive);

    const updated = await prisma.store.update({
      where: { id: req.params.id },
      data,
    });

    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete store
// @route   DELETE /api/superadmin/stores/:id
exports.deleteStore = async (req, res, next) => {
  try {
    const target = await prisma.store.findUnique({ where: { id: req.params.id } });
    if (!target) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }
    if (target.isDefault) {
      return res.status(400).json({ success: false, message: 'Cannot delete the default flagship store' });
    }

    await prisma.store.delete({ where: { id: req.params.id } });
    res.status(200).json({ success: true, message: 'Store deleted successfully' });
  } catch (error) {
    next(error);
  }
};

exports.provisionStoreDefaults = provisionStoreDefaults;
exports.slugify = slugify;
