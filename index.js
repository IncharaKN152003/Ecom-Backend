const dotenv = require("dotenv");
dotenv.config();

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const axios = require("axios"); // ✅ Added for OpenAI API calls
const Razorpay = require("razorpay");
const crypto = require("crypto");
const userRoutes = require("./routes/UserRoutes");
const Order = require("./models/Order");
const Invoice = require("./models/Invoice");
const Product = require("./models/Products");

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected Successfully ✅"))
  .catch((err) => console.log("MongoDB Error ❌:", err));

// ─────────────────────────────────────────
// RAZORPAY INSTANCE
// ─────────────────────────────────────────
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

app.use("/api", userRoutes);

// ─────────────────────────────────────────
// RAZORPAY ROUTES
// ─────────────────────────────────────────

// Step 1: Create Razorpay Order
app.post("/api/payment/create-order", async (req, res) => {
  try {
    const { amount, currency = "INR", receipt } = req.body;
    if (!amount) {
      return res.status(400).json({ success: false, message: "Amount is required" });
    }
    const options = {
      amount: Math.round(amount * 100), // Razorpay expects paise (1 INR = 100 paise)
      currency,
      receipt: receipt || `receipt_${Date.now()}`,
    };
    const order = await razorpay.orders.create(options);
    console.log("✅ Razorpay order created:", order.id);
    return res.status(200).json({ success: true, order });
  } catch (error) {
    console.error("❌ Razorpay order creation failed:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Step 2: Verify Razorpay Payment Signature
app.post("/api/payment/verify", async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: "Missing payment details" });
    }

    // Generate expected signature
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest("hex");

    const isValid = expectedSignature === razorpay_signature;
    if (isValid) {
      console.log("✅ Payment verified:", razorpay_payment_id);
      return res.status(200).json({
        success: true,
        message: "Payment verified successfully",
        paymentId: razorpay_payment_id,
      });
    } else {
      console.error("❌ Invalid payment signature");
      return res.status(400).json({ success: false, message: "Invalid payment signature" });
    }
  } catch (error) {
    console.error("❌ Payment verification failed:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ─────────────────────────────────────────
// ORDER ROUTES
// ─────────────────────────────────────────

app.post("/api/orders", async (req, res) => {
  try {
    const orderData = req.body;
    if (!orderData.userId) {
      return res.status(400).json({ success: false, message: "userId is required" });
    }
    const newOrder = new Order(orderData);
    const savedOrder = await newOrder.save();
    return res.status(201).json({ success: true, order: savedOrder });
  } catch (error) {
    console.error("❌ Error saving order:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/orders/user/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    let query;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      query = { userId: new mongoose.Types.ObjectId(userId) };
    } else {
      query = { userId: userId };
    }
    const orders = await Order.find(query).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, orders: orders });
  } catch (error) {
    console.error("❌ Error fetching orders:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ─────────────────────────────────────────
// INVOICE ROUTES
// ─────────────────────────────────────────

app.post("/api/invoices", async (req, res) => {
  try {
    const invoiceData = req.body;
    if (!invoiceData.userId) {
      return res.status(400).json({ success: false, message: "userId is required" });
    }
    if (invoiceData.subtotal === undefined || invoiceData.subtotal === null) {
      invoiceData.subtotal = invoiceData.totalAmount || 0;
    }
    if (!invoiceData.invoiceNumber) {
      const timestamp = Date.now();
      const random = Math.floor(Math.random() * 9000) + 1000;
      invoiceData.invoiceNumber = `INV-${timestamp}-${random}`;
    }
    const newInvoice = new Invoice(invoiceData);
    const savedInvoice = await newInvoice.save();
    console.log("✅ Invoice saved:", savedInvoice.invoiceNumber);
    return res.status(201).json({ success: true, invoice: savedInvoice });
  } catch (error) {
    console.error("❌ Error saving invoice:", error.message);
    if (error.errors) {
      Object.keys(error.errors).forEach(key => {
        console.error(`   Field "${key}": ${error.errors[key].message}`);
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/invoices/user/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    let query;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      query = { userId: new mongoose.Types.ObjectId(userId) };
    } else {
      query = { userId: userId };
    }
    const invoices = await Invoice.find(query).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, invoices: invoices });
  } catch (error) {
    console.error("❌ Error fetching invoices:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/invoices/:invoiceId", async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const invoice = await Invoice.findById(invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    return res.status(200).json({ success: true, invoice: invoice });
  } catch (error) {
    console.error("❌ Error fetching invoice:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ─────────────────────────────────────────
// PRODUCT ROUTES
// ─────────────────────────────────────────

app.get("/api/products", async (req, res) => {
  try {
    const { category, subCategory } = req.query;
    let query = {};
    if (category) query.category = { $regex: `^${category}$`, $options: "i" };
    if (subCategory) query.subCategory = { $regex: `^${subCategory}$`, $options: "i" };
    const products = await Product.find(query).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, products });
  } catch (error) {
    console.error("❌ Error fetching products:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/api/products/:productId", async (req, res) => {
  try {
    const product = await Product.findById(req.params.productId);
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    return res.status(200).json({ success: true, product });
  } catch (error) {
    console.error("❌ Error fetching product:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.post("/api/products", async (req, res) => {
  try {
    const productData = req.body;
    if (!productData.name || !productData.price || !productData.category) {
      return res.status(400).json({ success: false, message: "name, price and category are required" });
    }
    const newProduct = new Product(productData);
    const savedProduct = await newProduct.save();
    console.log("✅ Product saved:", savedProduct.name);
    return res.status(201).json({ success: true, product: savedProduct });
  } catch (error) {
    console.error("❌ Error saving product:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.put("/api/products/:productId", async (req, res) => {
  try {
    const updated = await Product.findByIdAndUpdate(
      req.params.productId,
      req.body,
      { new: true, runValidators: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    console.log("✅ Product updated:", updated.name);
    return res.status(200).json({ success: true, product: updated });
  } catch (error) {
    console.error("❌ Error updating product:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.delete("/api/products/:productId", async (req, res) => {
  try {
    const deleted = await Product.findByIdAndDelete(req.params.productId);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    console.log("✅ Product deleted:", deleted.name);
    return res.status(200).json({ success: true, message: "Product deleted successfully" });
  } catch (error) {
    console.error("❌ Error deleting product:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ─────────────────────────────────────────
// OPENAI CHATBOT ROUTE
// ─────────────────────────────────────────
app.post("/api/chat", async (req, res) => {
  try {
    const { messages } = req.body;
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ success: false, message: "messages array is required" });
    }

    const systemPrompt = `You are InchuCart's friendly shopping assistant. InchuCart is a premium luxury e-commerce store based in India.

Here is everything you know about InchuCart:

STORE INFO:
- Name: InchuCart — Luxury Fashion Store
- Rating: 4.8 stars, 10,000+ happy customers
- Based in India

PRODUCT CATEGORIES:
1. Men's Collection:
   - Suits & Blazers: Rs.12,999 to Rs.32,999 (Slim, Regular, Athletic fits)
   - Formal Shirts: Rs.2,499 to Rs.3,499
   - T-Shirts: Rs.999 to Rs.1,599 (XS to 4XL)
   - Jeans: Rs.2,999 to Rs.3,999 (Waist 28-40)
   - Trousers: Rs.2,999 to Rs.4,499

2. Luxury Watches (under Men's):
   - Rolex Submariner: Rs.8,50,000
   - Omega Speedmaster: Rs.6,20,000
   - Tag Heuer Carrera: Rs.2,45,000
   - Breitling Navitimer: Rs.3,95,000
   - Hublot Big Bang: Rs.8,95,000
   - IWC Portugieser: Rs.4,25,000
   - Panerai Luminor: Rs.3,75,000
   - Vacheron Constantin: Rs.18,50,000
   - Audemars Piguet Royal Oak: Rs.28,50,000

3. Women's Collection: Dresses, Tops, Bottoms, Outerwear
4. Kids Collection: Boys, Girls, Babies, Party Wear
5. Accessories: Bags, Belts, Sunglasses, Jewelry
6. Kids Accessories: Hair accessories, Hats, Bags, Sunglasses

POLICIES:
- Free shipping on orders above Rs.999
- Metro cities delivery: 3-7 business days
- Other areas: 5-10 business days
- 30-day easy returns & exchanges
- Damaged/wrong items: full refund in 5-7 business days
- Return pickup from doorstep

PAYMENT OPTIONS:
- Cash on Delivery (COD)
- UPI (GPay, PhonePe, Paytm)
- Credit/Debit Cards (via Razorpay)
- Net Banking
- All payments 100% secure

CURRENT OFFERS:
- Up to 30% OFF on Men's Fashion
- Up to 15% OFF on Luxury Watches
- Free shipping above Rs.999
- Newsletter subscribers get 10% OFF first order

NAVIGATION:
- My Orders: Profile icon > My Orders (or /orders)
- Wishlist: Click heart icon on any product (or /wishlist)
- Invoice: My Orders > Select Order > Download Invoice
- Cart: Top right cart icon (or /cart)

CONTACT:
- Email: support@inchucart.com
- Available: Mon-Sat, 9 AM to 6 PM
- Response within 24 hours

RULES:
- Always be friendly, helpful and concise
- Use relevant emojis to make responses engaging
- Only respond about InchuCart topics
- If asked something unrelated, politely redirect
- Keep responses under 150 words unless detail is needed`;

    const openaiResponse = await axios.post(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        model: "llama-3.1-8b-instant",
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        max_tokens: 400,
        temperature: 0.7,
      },
      {
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
        },
      }
    );

    const reply = openaiResponse.data.choices[0].message.content;
    console.log("✅ OpenAI reply generated");
    return res.status(200).json({ success: true, reply });

  } catch (error) {
    // ✅ Log full OpenAI error details
    if (error.response) {
      console.error("❌ OpenAI Error Status:", error.response.status);
      console.error("❌ OpenAI Error Data:", JSON.stringify(error.response.data, null, 2));
      return res.status(500).json({ 
        success: false, 
        message: error.response.data?.error?.message || "OpenAI API error",
        status: error.response.status
      });
    }
    console.error("❌ Chat route error:", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT} 🚀`);
  console.log("✅ Registered routes:");
  console.log("   POST   /api/chat");
  console.log("   POST   /api/payment/create-order");
  console.log("   POST   /api/payment/verify");
  console.log("   POST   /api/orders");
  console.log("   GET    /api/orders/user/:userId");
  console.log("   POST   /api/invoices");
  console.log("   GET    /api/invoices/user/:userId");
  console.log("   GET    /api/invoices/:invoiceId");
  console.log("   GET    /api/products");
  console.log("   GET    /api/products/:productId");
  console.log("   POST   /api/products");
  console.log("   PUT    /api/products/:productId");
  console.log("   DELETE /api/products/:productId");
});