const { nanoid } = require("nanoid");
const emailService = require("./emailService");
const { buildStorefrontOrderDetails } = require("../utils/storefrontOrderDetails");
const {
  parseStorefrontMoney,
  normalizeStorefrontItems,
  hydrateStorefrontItems,
} = require("../utils/storefrontCartItems");

function splitFullName(fullName = "") {
  const trimmed = String(fullName).trim();
  const parts = trimmed.split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || trimmed,
    lastName: parts.slice(1).join(" "),
  };
}

async function resolveCoupon(prisma, { couponCode, total, shippingCost }) {
  if (!couponCode) {
    return { couponDiscountAmount: 0, couponId: null, appliedCouponCode: null };
  }

  const now = new Date();
  const coupon = await prisma.coupons.findFirst({
    where: {
      code: String(couponCode).toUpperCase(),
      isActive: true,
      validFrom: { lte: now },
      validUntil: { gte: now },
    },
  });

  if (!coupon) {
    return { couponDiscountAmount: 0, couponId: null, appliedCouponCode: null };
  }

  const subtotal = Number(total) - Number(shippingCost || 0);
  if (coupon.minAmount && subtotal < coupon.minAmount) {
    const error = new Error(`El cupón requiere una compra mínima de $${coupon.minAmount}`);
    error.statusCode = 400;
    throw error;
  }

  const couponDiscountAmount = coupon.type === "PERCENTAGE"
    ? subtotal * (coupon.value / 100)
    : coupon.value;

  return {
    couponDiscountAmount,
    couponId: coupon.id,
    appliedCouponCode: coupon.code,
  };
}

function getMissingCheckoutFields({
  receiverName,
  receiverPhone,
  senderName,
  senderEmail,
  senderPhone,
  phone,
  deliveryDateTime,
  exactAddress,
  sector,
  cardMessage,
  observations,
  total,
}) {
  // El mensaje de la tarjeta y las observaciones son opcionales: exigirlos
  // bloqueaba el pago de productos que ni siquiera llevan tarjeta (perfumes,
  // desayunos, regalos) o de quien simplemente no tiene nada que anotar.
  return [
    [receiverName, "nombre de quien recibe"],
    [receiverPhone, "teléfono de quien recibe"],
    [senderName, "nombre de quien envía"],
    [senderEmail, "correo de quien envía"],
    [senderPhone || phone, "teléfono de quien envía"],
    [deliveryDateTime, "hora de entrega"],
    [exactAddress, "dirección exacta"],
    [sector, "sector"],
    [total, "total"],
  ]
    .filter(([value]) => !String(value ?? "").trim())
    .map(([, label]) => label);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

async function createPendingPayphoneOrder(prisma, payload) {
  const {
    productId,
    productName,
    productPrice,
    quantity = 1,
    items: rawItems,
    receiverName,
    receiverPhone,
    senderName,
    senderEmail,
    senderPhone,
    phone,
    deliveryDateTime,
    exactAddress,
    sector,
    shippingCost,
    cardMessage,
    observations,
    total,
    couponCode,
    storeUrl,
    paymentLabel = "Tarjeta (PayPhone Box)",
  } = payload;

  const missingFields = getMissingCheckoutFields({
    receiverName,
    receiverPhone,
    senderName,
    senderEmail,
    senderPhone,
    phone,
    deliveryDateTime,
    exactAddress,
    sector,
    cardMessage,
    observations,
    total,
  });

  if (missingFields.length > 0) {
    const error = new Error(`Faltan datos obligatorios: ${missingFields.join(", ")}.`);
    error.statusCode = 400;
    throw error;
  }

  if (!isValidEmail(senderEmail)) {
    const error = new Error("El correo de quien envía no tiene un formato válido.");
    error.statusCode = 400;
    throw error;
  }

  const { couponDiscountAmount, couponId, appliedCouponCode } = await resolveCoupon(prisma, {
    couponCode,
    total,
    shippingCost,
  });

  const finalTotal = Number(total) - couponDiscountAmount;
  const amountInCents = Math.round(finalTotal * 100);
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0) {
    throw Object.assign(new Error("El total del pedido debe ser mayor que cero."), { statusCode: 400 });
  }
  const orderNumber = `DIFIORI-${Date.now()}`;
  const clientTransactionId = nanoid(16);
  const senderParts = splitFullName(senderName);
  const normalizedItems = normalizeStorefrontItems(rawItems, {
    productId,
    productName,
    productPrice,
    quantity,
  });
  const hydratedItems = await hydrateStorefrontItems(prisma, normalizedItems);
  const storefrontDetails = buildStorefrontOrderDetails({
    senderName,
    senderEmail,
    senderPhone,
    receiverName,
    receiverPhone,
    phone,
    deliveryDateTime,
    exactAddress,
    sector,
    cardMessage,
    observations,
    paymentLabel,
  });

  const order = await prisma.$transaction(async (tx) => {
    const newOrder = await tx.order.create({
      data: {
        orderNumber,
        clientTransactionId,
        customerName: senderParts.firstName,
        customerLastName: senderParts.lastName,
        customerEmail: storefrontDetails.senderEmail,
        customerPhone: storefrontDetails.senderPhone,
        billingContactName: storefrontDetails.receiverName,
        billingPrincipalAddress: storefrontDetails.exactAddress || "No especificado",
        billingSecondAddress: null,
        customerReference: storefrontDetails.observations,
        subtotal: Number(total) - Number(shippingCost || 0) - couponDiscountAmount,
        tax: 0,
        shipping: Number(shippingCost || 0),
        total: finalTotal,
        paymentStatus: "PENDING",
        status: "PENDING",
        deliveryNotes: storefrontDetails.cardMessage,
        source: "TIENDA_WEB",
        discount_coupon_id: couponId,
        couponDiscountCode: appliedCouponCode,
        coupon_discounted_amount: couponDiscountAmount,
        total_discount_amount: couponDiscountAmount,
        orderNotes: `${storefrontDetails.orderNotes}${appliedCouponCode ? ` | Cupón: ${appliedCouponCode} (-$${couponDiscountAmount.toFixed(2)})` : ""}`,
      },
    });

    const orderItemsData = hydratedItems
      .filter((item) => item.productId)
      .map((item) => ({
        orderId: newOrder.id,
        productId: item.productId,
        quantity: Number(item.quantity),
        price: parseStorefrontMoney(item.price),
        variantName: item.variantName || null,
      }));

    if (orderItemsData.length > 0) {
      await tx.orderItem.createMany({
        data: orderItemsData,
      });
    }

    return newOrder;
  });

  // SMTP is independent of creating the payment session.
  void (async () => {
    try {
      const alertResult = await emailService.sendNewOrderAlert({
        orderNumber: order.orderNumber,
        customerName: senderName,
        customerEmail: storefrontDetails.senderEmail,
        customerPhone: storefrontDetails.senderPhone || phone,
        billingContactName: storefrontDetails.receiverName,
        receiverPhone,
        billingPrincipalAddress: storefrontDetails.exactAddress || "No especificado",
        billingCity: sector || "",
        subtotal: Number(total) - Number(shippingCost || 0) - couponDiscountAmount,
        tax: 0,
        shipping: Number(shippingCost || 0),
        total: finalTotal,
        paymentStatus: "PENDING",
        paymentMethod: paymentLabel,
        deliveryDateTime,
        cardMessage,
        observations,
        couponCode: appliedCouponCode,
        storeUrl,
        items: hydratedItems.map((item) => ({
          productName: item.productName || "Producto DIFIORI",
          quantity: Number(item.quantity || 1),
          price: parseStorefrontMoney(item.price),
          productImage: item.productImage || null,
          variantName: item.variantName || null,
        })),
      });
      if (alertResult?.success !== true) {
        throw new Error(alertResult?.error || "SMTP no confirmó la alerta del pedido PayPhone");
      }
    } catch (emailError) {
      console.error("PayPhone new order alert email error:", emailError);
    }
  })();

  return {
    order,
    amountInCents,
    finalTotal,
    clientTransactionId,
    orderNumber,
  };
}

async function finalizePayphoneOrder(prisma, payload) {
  const {
    clientTransactionId,
    payphoneTransactionId,
    transactionStatus,
    amount,
    authorizationCode,
  } = payload;

  if (!clientTransactionId) {
    const error = new Error("Faltan datos de confirmación.");
    error.statusCode = 400;
    throw error;
  }

  const order = await prisma.order.findUnique({ where: { clientTransactionId } });
  if (!order) {
    const error = new Error("Orden no encontrada.");
    error.statusCode = 404;
    throw error;
  }

  if (order.paymentStatus === "PAID") {
    return {
      order,
      paymentStatus: order.paymentStatus,
      approved: order.paymentStatus === "PAID",
      alreadyProcessed: true,
    };
  }

  const normalizedTransactionStatus = String(transactionStatus || "").trim().toLowerCase();
  const isCancelled = ["cancelled", "canceled"].includes(normalizedTransactionStatus);

  if (!payphoneTransactionId) {
    throw Object.assign(new Error("Falta la transacción de PayPhone. El pedido sigue pendiente."), { statusCode: 400 });
  }

  const approved = normalizedTransactionStatus === "approved";
  const normalizedAmount = Number(amount);
  if (approved) {
    const expectedAmountCents = Math.round(Number(order.total) * 100);
    const amountMismatch = !Number.isSafeInteger(normalizedAmount) || Math.abs(normalizedAmount - expectedAmountCents) > 2;
    if (amountMismatch) {
      await prisma.order.updateMany({
        where: { id: order.id, paymentStatus: { not: "PAID" } },
        data: {
          paymentVerificationNotes: "PayPhone: monto inconsistente; revisar el cobro antes de reintentar.",
          payPhoneTransactionId: String(payphoneTransactionId),
        },
      });

      const error = new Error("Error de integridad en el pago.");
      error.statusCode = 400;
      throw error;
    }
  }

  const newPaymentStatus = approved ? "PAID" : isCancelled ? "CANCELLED" : ["rejected", "failed", "declined"].includes(normalizedTransactionStatus) ? "FAILED" : "PENDING";
  const updatedOrder = await prisma.$transaction(async (tx) => {
    const update = await tx.order.updateMany({
      where: { id: order.id, paymentStatus: { not: "PAID" } },
      data: {
        paymentStatus: newPaymentStatus,
        payPhoneTransactionId: String(payphoneTransactionId),
        payPhoneAuthCode: authorizationCode || null,
        paidAt: approved ? new Date() : null,
      },
    });
    if (update.count && approved && order.discount_coupon_id) {
      await tx.coupons.update({
        where: { id: order.discount_coupon_id },
        data: { usesTotal: { increment: 1 } },
      });
    }
    return tx.order.findUnique({ where: { id: order.id } });
  });

  return {
    order: updatedOrder,
    paymentStatus: updatedOrder.paymentStatus,
    approved: updatedOrder.paymentStatus === "PAID",
    alreadyProcessed: false,
  };
}

module.exports = {
  createPendingPayphoneOrder,
  finalizePayphoneOrder,
};
