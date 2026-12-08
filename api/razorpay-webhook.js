
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "POST only"
    });
  }

  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.headers["x-razorpay-signature"];

    if (!secret || !signature) {
      return res.status(400).json({
        success: false,
        message: "Webhook configuration missing"
      });
    }

    // Read original raw request body
    const chunks = [];

    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }

    const rawBody = Buffer.concat(chunks);

    // Verify Razorpay signature
    const expected = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const expectedBuffer = Buffer.from(expected, "hex");
    const receivedBuffer = Buffer.from(signature, "hex");

    if (
      expectedBuffer.length !== receivedBuffer.length ||
      !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid webhook signature"
      });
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

    const paymentStatus =
      event.event === "payment.captured" ? "paid" : "failed";

    const { error } = await supabase
      .from("orders")
      .update({ payment_status: paymentStatus })
      .eq("razorpay_order_id", orderId);

    if (error) {
      console.error("Supabase error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Database update failed"
      });
    }

    return res.status(200).json({
      success: true,
      received: true
    });

  } catch (error) {
    console.error("Webhook error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Webhook processing failed"
    });
  }
};

// Disable automatic body parsing for raw signature verification
module.exports.config = {
  api: {
    bodyParser: false
  }
};
