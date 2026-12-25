#!/usr/bin/env node
/**
 * DigiMenu Developer & Super Admin CLI
 * Usage:
 *   node src/cli.js status
 *   node src/cli.js list-stores
 *   node src/cli.js list-owners
 *   node src/cli.js assign-owner "<ownerName>" <email> <password> "<storeName>" [slug]
 *   node src/cli.js create-superadmin "<name>" <email> <password>
 *   node src/cli.js reset-tables
 *   node src/cli.js dump
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { prisma } = require('./config/db');
const { provisionStoreDefaults, slugify } = require('./controllers/storeController');

async function main() {
  const [, , cmd, ...args] = process.argv;
  await prisma.$connect();

  switch (cmd) {
    case 'status': {
      const start = Date.now();
      await prisma.$queryRaw`SELECT 1`;
      const latencyMs = Date.now() - start;
      const [stores, admins, categories, menuItems, tables, orders] = await Promise.all([
        prisma.store.count(),
        prisma.admin.count(),
        prisma.category.count(),
        prisma.menuItem.count(),
        prisma.table.count(),
        prisma.order.count(),
      ]);
      console.log('=== DigiMenu Enterprise SuperAdmin Status ===');
      console.log(`Neon PostgreSQL: CONNECTED (${latencyMs}ms)`);
      console.log({ stores, admins, categories, menuItems, tables, orders });
      break;
    }

    case 'list-stores': {
      const stores = await prisma.store.findMany({
        include: {
          admins: { select: { name: true, email: true, role: true } },
          _count: { select: { menuItems: true, tables: true, orders: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      console.table(
        stores.map((s) => ({
          id: s.id,
          name: s.name,
          slug: s.slug,
          active: s.isActive,
          plan: s.plan,
          owners: s.admins.map((a) => a.email).join(', ') || 'None',
          items: s._count.menuItems,
          tables: s._count.tables,
          orders: s._count.orders,
        }))
      );
      break;
    }

    case 'list-owners': {
      const accounts = await prisma.admin.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          store: { select: { name: true, slug: true } },
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      });
      console.table(
        accounts.map((a) => ({
          id: a.id,
          name: a.name,
          email: a.email,
          role: a.role,
          store: a.store ? `${a.store.name} (${a.store.slug})` : 'Global (SuperAdmin)',
        }))
      );
      break;
    }

    case 'assign-owner': {
      const [ownerName, email, password, storeName, rawSlug] = args;
      if (!ownerName || !email || !password || !storeName) {
        console.error('Usage: node src/cli.js assign-owner "<ownerName>" <email> <password> "<storeName>" [slug]');
        process.exitCode = 1;
        break;
      }
      const slug = slugify(rawSlug || storeName);
      const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));

      const result = await prisma.$transaction(async (tx) => {
        const store = await tx.store.create({
          data: { name: storeName.trim(), slug, isActive: true, plan: 'standard' },
        });
        await provisionStoreDefaults(tx, store.id, 4);
        const owner = await tx.admin.create({
          data: {
            name: ownerName.trim(),
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            role: 'admin',
            storeId: store.id,
          },
          select: { id: true, name: true, email: true, role: true, storeId: true },
        });
        return { store, owner };
      }, { timeout: 15000 });
      console.log('Assigned new Store Owner with full admin features:', result);
      break;
    }

    case 'create-superadmin': {
      const [name, email, password] = args;
      if (!name || !email || !password) {
        console.error('Usage: node src/cli.js create-superadmin "<name>" <email> <password>');
        process.exitCode = 1;
        break;
      }
      const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));
      const user = await prisma.admin.create({
        data: {
          name: name.trim(),
          email: email.toLowerCase().trim(),
          password: hashedPassword,
          role: 'superadmin',
        },
        select: { id: true, name: true, email: true, role: true },
      });
      console.log('Created superadmin account:', user);
      break;
    }

    case 'reset-tables': {
      const res = await prisma.table.updateMany({ data: { status: 'available' } });
      console.log(`Reset ${res.count} table(s) to available.`);
      break;
    }

    case 'seed-defaults': {
      let defaultStore = await prisma.store.findFirst({ where: { isDefault: true } });
      if (!defaultStore) {
        defaultStore = await prisma.store.upsert({
          where: { slug: 'default' },
          update: { isDefault: true },
          create: {
            name: 'DigiMenu Flagship Cafe',
            slug: 'default',
            isDefault: true,
            isActive: true,
            plan: 'enterprise',
          },
        });
      }
      await Promise.all([
        prisma.admin.updateMany({ where: { storeId: null, role: { not: 'superadmin' } }, data: { storeId: defaultStore.id } }),
        prisma.category.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
        prisma.menuItem.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
        prisma.table.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
        prisma.order.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
      ]);
      console.log('Default flagship store synced:', defaultStore.id, defaultStore.name);
      break;
    }

    case 'dump': {
      const [stores, admins, categories, menuItems, tables, orders] = await Promise.all([
        prisma.store.findMany(),
        prisma.admin.findMany({ select: { id: true, name: true, email: true, role: true, storeId: true, createdAt: true } }),
        prisma.category.findMany(),
        prisma.menuItem.findMany(),
        prisma.table.findMany(),
        prisma.order.findMany({ include: { items: true } }),
      ]);
      console.log(JSON.stringify({ stores, admins, categories, menuItems, tables, orders }, null, 2));
      break;
    }

    default: {
      console.log('DigiMenu SuperAdmin Enterprise CLI');
      console.log('Commands:');
      console.log('  status                                                       Check DB & enterprise counts');
      console.log('  list-stores                                                  List all stores & owners');
      console.log('  list-owners                                                  List all admin/owner accounts');
      console.log('  assign-owner "<name>" <email> <pass> "<storeName>" [slug]    Assign new owner + store + default menu/tables');
      console.log('  create-superadmin "<name>" <email> <pass>                    Create a superadmin (developer) account');
      console.log('  reset-tables                                                 Set all tables to available');
      console.log('  dump                                                         Print full DB JSON snapshot');
    }
  }

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error('CLI Error:', err.message);
  await prisma.$disconnect();
  process.exit(1);
});
