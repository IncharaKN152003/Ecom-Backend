const express = require("express");
const router = express.Router();
const {
  registerUser,
  loginUser,
  getUsers,
} = require("../Controller/UserController");

const Order = require("../models/Order");

router.post("/users/register", registerUser);
router.post("/users/login", loginUser);
router.get("/users", getUsers);

router.post("/orders", async (req, res) => {
  try {
    const orderData = req.body;
    if (!orderData.userId) {
      return res.status(400).json({ success: false, message: "userId is required" });
    }
    const newOrder = new Order(orderData);
    const savedOrder = await newOrder.save();
    return res.status(201).json({ success: true, order: savedOrder });
  } catch (error) {
    console.error("Error saving order:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
});

router.get("/orders/user/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const orders = await Order.find({ userId: userId }).sort({ createdAt: -1 });
    return res.status(200).json({ success: true, orders: orders });
  } catch (error) {
    console.error("Error fetching orders:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
});

module.exports = router;