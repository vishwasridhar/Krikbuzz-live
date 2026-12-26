const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/user");

// The model is injectable so the routes can be tested without a database.
const createAuthRouter = (UserModel = User) => {
  const router = express.Router();

  router.post("/signup", async (req, res) => {
    try {
      const { name, email, password } = req.body || {};

      if (
        typeof name !== "string" ||
        typeof email !== "string" ||
        typeof password !== "string" ||
        !name.trim() ||
        !email.trim() ||
        !password
      ) {
        return res.status(400).json({
          message: "Name, email, and password are required",
        });
      }

      const normalizedName = name.trim();
      const normalizedEmail = email.trim().toLowerCase();

      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(normalizedEmail)) {
        return res.status(400).json({
          message: "Please provide a valid email address",
        });
      }

      if (password.length < 8) {
        return res.status(400).json({
          message: "Password must be at least 8 characters long",
        });
      }

      if (!process.env.JWT_SECRET) {
        console.error("JWT_SECRET is not configured");
        return res.status(500).json({
          message: "Server configuration error",
        });
      }

      const existingUser = await UserModel.findOne({ email: normalizedEmail });
      if (existingUser) {
        return res.status(409).json({
          message: "Email already registered",
        });
      }

      // Public signup always creates a fan. Admin access must be granted separately.
      const newUser = new UserModel({
        name: normalizedName,
        email: normalizedEmail,
        password,
        role: "fan",
      });

      await newUser.save();

      const token = jwt.sign(
        { userId: newUser._id, role: newUser.role },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      );

      return res.status(201).json({
        token,
        user: {
          id: newUser._id,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role,
        },
      });
    } catch (error) {
      // A unique MongoDB index also protects against simultaneous signup requests.
      if (error && error.code === 11000) {
        return res.status(409).json({
          message: "Email already registered",
        });
      }

      console.error("Signup error:", error);
      return res.status(500).json({
        message: "Server error",
      });
    }
  });


  // Log in an existing fan or admin.
  router.post("/login", async (req, res) => {
    try {
      const { email, password, as } = req.body || {};

      if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        !email.trim() ||
        !password
      ) {
        return res.status(400).json({
          message: "Email and password are required",
        });
      }

      if (!process.env.JWT_SECRET) {
        console.error("JWT_SECRET is not configured");
        return res.status(500).json({
          message: "Server configuration error",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existingUser = await UserModel.findOne({ email: normalizedEmail });

      // Keep the response identical for unknown email and wrong password.
      if (!existingUser) {
        return res.status(401).json({
          message: "Invalid email or password",
        });
      }

      const isPasswordValid = await bcrypt.compare(password, existingUser.password);

      if (!isPasswordValid) {
        return res.status(401).json({
          message: "Invalid email or password",
        });
      }

      // Checked after the password, so roles are not revealed to strangers.
      if (as === "admin" && existingUser.role !== "admin") {
        return res.status(403).json({
          message: "This account is not an admin",
        });
      }

      const token = jwt.sign(
        { userId: existingUser._id, role: existingUser.role },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      );

      return res.status(200).json({
        message: "Login successful",
        token,
        user: {
          id: existingUser._id,
          name: existingUser.name,
          email: existingUser.email,
          role: existingUser.role,
        },
      });
    } catch (error) {
      console.error("Login error:", error);
      return res.status(500).json({
        message: "Server error",
      });
    }
  });

  return router;
};

module.exports = createAuthRouter();
module.exports.createAuthRouter = createAuthRouter;
