
const Razorpay = require("razorpay");
const { createClient } = require("@supabase/supabase-js");
const crypto = require("crypto");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "POST method only"
    });
  }

  try {
    const {
      items,
      latitude,
      longitude,
      customer_name,
      phone,
      address
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty"
      });
    }

    if (
      !customer_name ||
      !phone ||
      !address ||
      String(phone).replace(/\D/g, "").length < 10
    ) {
      return res.status(400).json({
        success: false,
        message: "Customer details are required"
      });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({
        success: false,
        message: "Valid GPS location required"
      });
    }

    const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_TEST_KEY_ID,
  key_secret: process.env.RAZORPAY_TEST_KEY_SECRET
});

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    const ids = [...new Set(items.map(item => String(item.id)))];

    const { data: products, error } = await supabase
      .from("products")
      .select("*")
      .in("id", ids);

    if (error) {
  console.error("Product Lookup Error:", error);
  throw new Error("Supabase Error: " + error.message);
}

if (!products || products.length !== ids.length) {
  console.error("Product ID Mismatch:", {
    requestedIds: ids,
    foundCount: products ? products.length : 0,
    requestedCount: ids.length
  });

  throw new Error(
    "Product ID mismatch. Requested: " +
    ids.length +
    ", Found: " +
    (products ? products.length : 0)
  );
}

    let subtotal = 0;
    const verifiedItems = [];

    for (const item of items) {
      const product = products.find(
        p => String(p.id) === String(item.id)
      );

      const qty = Number(item.quantity ?? item.qty);

      if (!product || !Number.isInteger(qty) || qty < 1) {
        throw new Error("Invalid product or quantity");
      }

      if (Number(product.stock) < qty) {
        throw new Error("Insufficient stock: " + product.name);
      }

      const price = Number(product.price);

      if (!Number.isFinite(price) || price < 0) {
        throw new Error("Invalid product price");
      }

      subtotal += price * qty;

      verifiedItems.push({
        id: product.id,
        name: product.name,
        qty,
        price
      });
    }

    const shopLat = 13.1498713;
    const shopLng = 80.2069035;

    const toRad = value => value * Math.PI / 180;

    const dLat = toRad(lat - shopLat);
    const dLng = toRad(lng - shopLng);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(shopLat)) *
      Math.cos(toRad(lat)) *
      Math.sin(dLng / 2) ** 2;

    const distance = 6371 * 2 *
      Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    if (distance > 20) {
      return res.status(400).json({
        success: false,
        message: "Delivery charge requires manual confirmation"
      });
    }

    let deliveryFee = 0;

    if (subtotal >= 499) {
      deliveryFee = 0;
    } else if (distance > 15) {
      deliveryFee = 100;
    } else if (distance > 10) {
      deliveryFee = 80;
    } else if (distance > 5) {
      deliveryFee = 50;
    } else if (distance > 3) {
      deliveryFee = 40;
    } else if (distance > 1) {
      deliveryFee = 20;
    }

    const total = Number((subtotal + deliveryFee).toFixed(2));

    if (!Number.isFinite(total) || total <= 0) {
      throw new Error("Invalid order total");
    }

    const dbOrderId = String(crypto.randomInt(1000000, 9999999));

    const order = await razorpay.orders.create({
      amount: Math.round(total * 100),
      currency: "INR",
      receipt: "chandra_" + Date.now(),
      notes: {
        db_order_id: dbOrderId,
        customer_name: String(customer_name),
        phone: String(phone),
        distance_km: distance.toFixed(2),
        delivery_fee: String(deliveryFee)
      }
    });

    const { error: insertError } = await supabase
      .from("orders")
      .insert({
        id: dbOrderId,
        customer_name: String(customer_name),
        phone: String(phone),
        address: String(address),
        payment: "UPI",
        total,
        items: verifiedItems,
        status: "Pending",
        delivery_type: "chennai_local",
        delivery_fee: deliveryFee,
        distance_km: Number(distance.toFixed(3)),
        razorpay_order_id: order.id,
        payment_status: "pending"
      });

    if (insertError) {
      console.error("Supabase Order Insert Error:", insertError.message);
      throw new Error("Unable to save pending order");
    }

    return res.status(200).json({
      success: true,
      keyId: process.env.RAZORPAY_TEST_KEY_ID,
      orderId: order.id,
      dbOrderId,
      amount: order.amount,
      currency: order.currency,
      subtotal: Number(subtotal.toFixed(2)),
      distanceKm: Number(distance.toFixed(2)),
      deliveryFee,
      total,
      items: verifiedItems
    });

  } catch (error) {
    console.error("CHANDRA Razorpay Error:", error.message);

    return res.status(500).json({
      success: false,
      message: error.message || "Unable to create payment order"
    });
  }
};
