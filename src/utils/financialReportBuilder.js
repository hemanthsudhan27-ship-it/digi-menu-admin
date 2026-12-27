const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const VALID_PERIODS = ['daily', 'weekly', 'monthly', 'all'];

function getPeriodRange(period = 'monthly', now = new Date()) {
  const cleanPeriod = VALID_PERIODS.includes(period) ? period : 'monthly';
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  if (cleanPeriod === 'all') {
    return {
      period: 'all',
      label: 'All Time',
      start: null,
      end,
      prevStart: null,
      prevEnd: null,
    };
  }

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (cleanPeriod === 'daily') {
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - 1);
    const prevEnd = new Date(prevStart);
    prevEnd.setHours(23, 59, 59, 999);
    return {
      period: 'daily',
      label: `Today (${start.toISOString().slice(0, 10)})`,
      start,
      end,
      prevStart,
      prevEnd,
    };
  }

  if (cleanPeriod === 'weekly') {
    start.setDate(start.getDate() - 6);
    const prevEnd = new Date(start);
    prevEnd.setMilliseconds(-1);
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - 7);
    return {
      period: 'weekly',
      label: 'Last 7 Days',
      start,
      end,
      prevStart,
      prevEnd,
    };
  }

  start.setDate(start.getDate() - 29);
  const prevEnd = new Date(start);
  prevEnd.setMilliseconds(-1);
  const prevStart = new Date(start);
  prevStart.setDate(prevStart.getDate() - 30);
  return {
    period: 'monthly',
    label: 'Last 30 Days',
    start,
    end,
    prevStart,
    prevEnd,
  };
}

function formatHourLabel(hour) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${h} ${suffix}`;
}

function buildTrendBuckets(orders, period, start, end) {
  const map = new Map();

  if (period === 'daily') {
    for (let h = 0; h < 24; h += 1) {
      const key = String(h).padStart(2, '0');
      map.set(key, { key, label: formatHourLabel(h), orders: 0, paidRevenue: 0, gst: 0, grossSubtotal: 0 });
    }
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const d = new Date(o.createdAt);
      const key = String(d.getHours()).padStart(2, '0');
      const bucket = map.get(key);
      if (!bucket) continue;
      bucket.orders += 1;
      bucket.grossSubtotal = round2(bucket.grossSubtotal + o.totalAmount);
      if (o.paymentStatus === 'paid') {
        bucket.paidRevenue = round2(bucket.paidRevenue + o.totalAmount);
        bucket.gst = round2(bucket.paidRevenue * 0.05);
      }
    }
    return Array.from(map.values()).filter((b) => b.orders > 0 || (Number(b.key) >= 8 && Number(b.key) <= 22));
  }

  if (period === 'weekly' || period === 'monthly') {
    const cursor = new Date(start);
    while (cursor <= end) {
      const key = cursor.toISOString().slice(0, 10);
      const label =
        period === 'weekly'
          ? cursor.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })
          : cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      map.set(key, { key, label, orders: 0, paidRevenue: 0, gst: 0, grossSubtotal: 0 });
      cursor.setDate(cursor.getDate() + 1);
    }

    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const key = new Date(o.createdAt).toISOString().slice(0, 10);
      const bucket = map.get(key);
      if (!bucket) continue;
      bucket.orders += 1;
      bucket.grossSubtotal = round2(bucket.grossSubtotal + o.totalAmount);
      if (o.paymentStatus === 'paid') {
        bucket.paidRevenue = round2(bucket.paidRevenue + o.totalAmount);
        bucket.gst = round2(bucket.paidRevenue * 0.05);
      }
    }
    return Array.from(map.values());
  }

  const sorted = [...orders].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  for (const o of sorted) {
    if (o.status === 'cancelled') continue;
    const d = new Date(o.createdAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        orders: 0,
        paidRevenue: 0,
        gst: 0,
        grossSubtotal: 0,
      });
    }
    const bucket = map.get(key);
    bucket.orders += 1;
    bucket.grossSubtotal = round2(bucket.grossSubtotal + o.totalAmount);
    if (o.paymentStatus === 'paid') {
      bucket.paidRevenue = round2(bucket.paidRevenue + o.totalAmount);
      bucket.gst = round2(bucket.paidRevenue * 0.05);
    }
  }
  return Array.from(map.values());
}

function buildFinancialReport({
  periodInfo,
  orders,
  previousOrders = [],
  menuItems = [],
  stores = null,
}) {
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const paidOrders = validOrders.filter((o) => o.paymentStatus === 'paid');
  const unpaidOrders = validOrders.filter((o) => o.paymentStatus !== 'paid');
  const cancelledOrders = orders.filter((o) => o.status === 'cancelled');

  const grossSubtotal = round2(validOrders.reduce((s, o) => s + o.totalAmount, 0));
  const paidSubtotal = round2(paidOrders.reduce((s, o) => s + o.totalAmount, 0));
  const paidGst = round2(paidSubtotal * 0.05);
  const paidGrandTotal = round2(paidSubtotal + paidGst);
  const pendingSubtotal = round2(unpaidOrders.reduce((s, o) => s + o.totalAmount, 0));
  const pendingGrandTotal = round2(pendingSubtotal * 1.05);
  const cancelledAmount = round2(cancelledOrders.reduce((s, o) => s + o.totalAmount, 0));

  const prevPaidRevenue = round2(
    previousOrders
      .filter((o) => o.status !== 'cancelled' && o.paymentStatus === 'paid')
      .reduce((s, o) => s + o.totalAmount, 0)
  );
  const prevOrderCount = previousOrders.filter((o) => o.status !== 'cancelled').length;

  let revenueGrowthPct = null;
  if (periodInfo.prevStart) {
    revenueGrowthPct =
      prevPaidRevenue > 0
        ? Math.round(((paidSubtotal - prevPaidRevenue) / prevPaidRevenue) * 1000) / 10
        : paidSubtotal > 0
          ? 100
          : 0;
  }

  let orderGrowthPct = null;
  if (periodInfo.prevStart) {
    orderGrowthPct =
      prevOrderCount > 0
        ? Math.round(((validOrders.length - prevOrderCount) / prevOrderCount) * 1000) / 10
        : validOrders.length > 0
          ? 100
          : 0;
  }

  const averageOrderValue = paidOrders.length > 0 ? round2(paidSubtotal / paidOrders.length) : 0;

  const paymentMethods = ['cash', 'upi', 'card'].map((method) => {
    const matched = paidOrders.filter((o) => o.paymentMethod === method);
    const subtotal = round2(matched.reduce((s, o) => s + o.totalAmount, 0));
    const gst = round2(subtotal * 0.05);
    return {
      method,
      count: matched.length,
      subtotal,
      gst,
      grandTotal: round2(subtotal + gst),
      sharePct: paidSubtotal > 0 ? Math.round((subtotal / paidSubtotal) * 1000) / 10 : 0,
    };
  });

  const orderStatuses = ['received', 'preparing', 'ready', 'served', 'completed', 'cancelled'].map(
    (status) => {
      const matched = orders.filter((o) => o.status === status);
      return {
        status,
        count: matched.length,
        amount: round2(matched.reduce((s, o) => s + o.totalAmount, 0)),
      };
    }
  );

  const menuById = new Map();
  const itemPerfMap = new Map();

  for (const m of menuItems) {
    menuById.set(m.id, m);
    itemPerfMap.set(m.id, {
      menuItemId: m.id,
      name: m.name,
      category: m.category?.name || 'Uncategorized',
      storeName: m.store?.name || null,
      price: round2(m.price),
      inStock: Boolean(m.inStock),
      isVeg: Boolean(m.isVeg),
      unitsSold: 0,
      orderAppearances: 0,
      revenue: 0,
    });
  }

  const categoryMap = new Map();
  const hourMap = new Map();
  for (let h = 0; h < 24; h += 1) {
    hourMap.set(h, { hour: h, label: formatHourLabel(h), orders: 0, revenue: 0 });
  }

  for (const ord of validOrders) {
    const hr = new Date(ord.createdAt).getHours();
    const hBucket = hourMap.get(hr);
    if (hBucket) {
      hBucket.orders += 1;
      hBucket.revenue = round2(hBucket.revenue + ord.totalAmount);
    }

    const seenInOrder = new Set();
    for (const oi of ord.items || []) {
      const qty = Number(oi.quantity || 1);
      const lineRev = round2(Number(oi.price || 0) * qty);
      const key = oi.menuItemId || `custom:${oi.name}`;
      const catalogItem = oi.menuItemId ? menuById.get(oi.menuItemId) : null;
      const categoryName = catalogItem?.category?.name || oi.menuItem?.category?.name || 'Specials';

      if (!itemPerfMap.has(key)) {
        itemPerfMap.set(key, {
          menuItemId: oi.menuItemId || null,
          name: oi.name,
          category: categoryName,
          storeName: null,
          price: round2(oi.price),
          inStock: true,
          isVeg: true,
          unitsSold: 0,
          orderAppearances: 0,
          revenue: 0,
        });
      }

      const itemStat = itemPerfMap.get(key);
      itemStat.unitsSold += qty;
      itemStat.revenue = round2(itemStat.revenue + lineRev);
      if (!seenInOrder.has(key)) {
        itemStat.orderAppearances += 1;
        seenInOrder.add(key);
      }

      if (!categoryMap.has(categoryName)) {
        categoryMap.set(categoryName, { category: categoryName, unitsSold: 0, revenue: 0 });
      }
      const catStat = categoryMap.get(categoryName);
      catStat.unitsSold += qty;
      catStat.revenue = round2(catStat.revenue + lineRev);
    }
  }

  const allItemStats = Array.from(itemPerfMap.values()).map((it) => ({
    ...it,
    revenueSharePct: grossSubtotal > 0 ? Math.round((it.revenue / grossSubtotal) * 1000) / 10 : 0,
  }));

  const soldItems = allItemStats
    .filter((i) => i.unitsSold > 0)
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);

  const topPerformers = soldItems.slice(0, 10);

  const maxUnits = soldItems.reduce((m, i) => Math.max(m, i.unitsSold), 0);
  const lowThreshold = Math.max(1, Math.floor(maxUnits * 0.2));

  const needsReview = allItemStats
    .filter((it) => it.unitsSold === 0 || (maxUnits >= 4 && it.unitsSold <= lowThreshold) || !it.inStock)
    .map((it) => {
      let reviewReason = 'Low demand in period';
      if (!it.inStock) {
        reviewReason = 'Out of stock — missing sales';
      } else if (it.unitsSold === 0) {
        reviewReason = 'Zero orders in this period';
      } else {
        reviewReason = `Low volume (${it.unitsSold} sold vs top item ${maxUnits})`;
      }
      return { ...it, reviewReason };
    })
    .sort((a, b) => a.unitsSold - b.unitsSold || a.revenue - a.revenue)
    .slice(0, 12);

  const categories = Array.from(categoryMap.values())
    .map((c) => ({
      ...c,
      sharePct: grossSubtotal > 0 ? Math.round((c.revenue / grossSubtotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const peakHours = Array.from(hourMap.values()).filter((h) => h.orders > 0);
  const busiestHour = [...peakHours].sort((a, b) => b.orders - a.orders || b.revenue - a.revenue)[0] || null;

  const trend = buildTrendBuckets(orders, periodInfo.period, periodInfo.start, periodInfo.end);

  let storeBreakdown = undefined;
  if (Array.isArray(stores)) {
    storeBreakdown = stores
      .map((st) => {
        const sOrders = validOrders.filter((o) => o.storeId === st.id);
        const sPaid = sOrders.filter((o) => o.paymentStatus === 'paid');
        const sPaidSubtotal = round2(sPaid.reduce((s, o) => s + o.totalAmount, 0));
        const sGrossSubtotal = round2(sOrders.reduce((s, o) => s + o.totalAmount, 0));
        const sPending = round2(
          sOrders.filter((o) => o.paymentStatus !== 'paid').reduce((s, o) => s + o.totalAmount, 0) * 1.05
        );

        const sItemTotals = new Map();
        for (const ord of sOrders) {
          for (const oi of ord.items || []) {
            sItemTotals.set(oi.name, (sItemTotals.get(oi.name) || 0) + Number(oi.quantity || 1));
          }
        }
        let topItem = null;
        let topQty = 0;
        for (const [name, qty] of sItemTotals.entries()) {
          if (qty > topQty) {
            topQty = qty;
            topItem = `${name} (${qty})`;
          }
        }

        return {
          storeId: st.id,
          name: st.name,
          slug: st.slug,
          isActive: st.isActive,
          plan: st.plan,
          ordersCount: sOrders.length,
          paidOrdersCount: sPaid.length,
          grossSubtotal: sGrossSubtotal,
          paidRevenue: sPaidSubtotal,
          gstCollected: round2(sPaidSubtotal * 0.05),
          paidGrandTotal: round2(sPaidSubtotal * 1.05),
          pendingCollection: sPending,
          avgOrderValue: sPaid.length > 0 ? round2(sPaidSubtotal / sPaid.length) : 0,
          revenueSharePct: paidSubtotal > 0 ? Math.round((sPaidSubtotal / paidSubtotal) * 1000) / 10 : 0,
          topItem,
        };
      })
      .sort((a, b) => b.paidRevenue - a.paidRevenue);
  }

  return {
    period: periodInfo.period,
    periodLabel: periodInfo.label,
    range: {
      start: periodInfo.start ? periodInfo.start.toISOString() : null,
      end: periodInfo.end.toISOString(),
    },
    summary: {
      totalOrders: orders.length,
      validOrders: validOrders.length,
      paidOrders: paidOrders.length,
      unpaidOrders: unpaidOrders.length,
      cancelledOrders: cancelledOrders.length,
      grossSubtotal,
      paidSubtotal,
      paidGst,
      paidGrandTotal,
      pendingSubtotal,
      pendingGrandTotal,
      cancelledAmount,
      averageOrderValue,
      previousPaidRevenue: prevPaidRevenue,
      revenueGrowthPct,
      orderGrowthPct,
      peakHourLabel: busiestHour ? `${busiestHour.label} (${busiestHour.orders} orders)` : 'No orders yet',
    },
    paymentMethods,
    orderStatuses,
    trend,
    categories,
    topPerformers,
    needsReview,
    peakHours,
    storeBreakdown,
  };
}

module.exports = {
  getPeriodRange,
  buildFinancialReport,
};
