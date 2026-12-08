
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false });
  }

  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.headers["x-razorpay-signature"];

    if (!secret || !signature) {
      return res.status(400).json({ success: false });
    }

    const body = req.body;
    const rawBody = Buffer.isBuffer(body)
      ? body
      : Buffer.from(JSON.stringify(body));

    const expected = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const a = Buffer.from(expected);
    const b = Buffer.from(signature);

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(400).json({ success: false });
    }

    const event = JSON.parse(rawBody.toString("utf8"));

    if (
      event.event !== "payment.captured" &&
      event.event !== "payment.failed"
    ) {
      return res.status(200).json({ received: true });
    }

    const payment = event.payload?.payment?.entity;
    const orderId = payment?.order_id;

    if (!orderId) {
      return res.status(200).json({ received: true });
    }

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    const status =
      event.event === "payment.captured" ? "paid" : "failed";

    const { error } = await supabase
      .from("orders")
      .update({ payment_status: status })
      .eq("razorpay_order_id", orderId);

    if (error) {
      console.error("Webhook database error:", error.message);
      return res.status(500).json({ success: false });
    }

    return res.status(200).json({ received: true });

  } catch (error) {
    console.error("Webhook error:", error.message);
    return res.status(500).json({ success: false });
  }
};
