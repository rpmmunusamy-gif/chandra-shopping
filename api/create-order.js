
const Razorpay = require("razorpay");
const { createClient } = require("@supabase/supabase-js");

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
      longitude
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty"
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
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET
    });

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    const ids = items.map(item => String(item.id));
    const { data: products, error } = await supabase
      .from("products")
      .select("*")
      .in("id", ids);

    if (error || !products || products.length !== ids.length) {
      throw new Error("Product verification failed");
    }

    let subtotal = 0;
    const verifiedItems = [];

    for (const item of items) {
      const product = products.find(
        p => String(p.id) === String(item.id)
      );

      const qty = Number(item.quantity);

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
        quantity: qty,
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

    let deliveryFee = 0;

    if (distance > 20) {
      return res.status(400).json({
        success: false,
        message: "Delivery charge requires manual confirmation"
      });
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

    const total = subtotal + deliveryFee;

    if (!Number.isFinite(total) || total <= 0) {
      throw new Error("Invalid order total");
    }

    const order = await razorpay.orders.create({
      amount: Math.round(total * 100),
      currency: "INR",
      receipt: "chandra_" + Date.now(),
      notes: {
        distance_km: distance.toFixed(2),
        delivery_fee: String(deliveryFee)
      }
    });

    return res.status(200).json({
      success: true,
      keyId: process.env.RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      subtotal: Number(subtotal.toFixed(2)),
      distanceKm: Number(distance.toFixed(2)),
      deliveryFee,
      total: Number(total.toFixed(2)),
      items: verifiedItems
    });

  } catch (error) {
    console.error("CHANDRA Razorpay Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to create payment order"
    });
  }
};
