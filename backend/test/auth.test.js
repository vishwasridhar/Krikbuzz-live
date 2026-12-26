const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { createAuthRouter } = require("../routes/auth");

process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";

function buildTestServer(userRecord) {
  class FakeUser {
    constructor(data) {
      Object.assign(this, data);
      this._id = "user-test-id";
      this.role = data.role || "fan";
    }
    async save() {
      this.password = await bcrypt.hash(this.password, 10);
      userRecord.current = this;
    }
    static async findOne(query) {
      userRecord.lastQuery = query;
      if (userRecord.current && userRecord.current.email === query.email) {
        return userRecord.current;
      }
      return null;
    }
  }

  const app = express();
  app.use(express.json());
  app.use("/api/auth", createAuthRouter(FakeUser));
  const server = http.createServer(app);

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function post(baseUrl, path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("signup creates a fan and returns a JWT without a password", async () => {
  const record = {};
  const server = await buildTestServer(record);
  try {
    const response = await post(server.baseUrl, "/api/auth/signup", {
      name: "  Vishwa  ",
      email: " VISHWA@example.com ",
      password: "Test@12345",
      role: "admin",
    });
    const data = await response.json();

    assert.equal(response.status, 201);
    assert.equal(data.user.name, "Vishwa");
    assert.equal(data.user.email, "vishwa@example.com");
    assert.equal(data.user.role, "fan");
    assert.equal(typeof data.token, "string");
    assert.equal("password" in data.user, false);
    assert.equal(record.current.role, "fan");
    assert.notEqual(record.current.password, "Test@12345");
    assert.equal(jwt.verify(data.token, process.env.JWT_SECRET).role, "fan");
  } finally {
    await server.close();
  }
});

test("signup rejects missing required fields", async () => {
  const server = await buildTestServer({});
  try {
    const response = await post(server.baseUrl, "/api/auth/signup", {
      email: "fan@example.com",
      password: "Test@12345",
    });
    assert.equal(response.status, 400);
  } finally {
    await server.close();
  }
});

test("login accepts normalized email and correct password", async () => {
  const record = {
    current: {
      _id: "user-123",
      name: "Vishwa",
      email: "vishwa@example.com",
      password: await bcrypt.hash("Test@12345", 10),
      role: "fan",
    },
  };
  const server = await buildTestServer(record);
  try {
    const response = await post(server.baseUrl, "/api/auth/login", {
      email: "  VISHWA@EXAMPLE.COM ",
      password: "Test@12345",
    });
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.user.email, "vishwa@example.com");
    assert.equal(data.user.role, "fan");
    assert.equal(typeof data.token, "string");
    assert.equal("password" in data.user, false);
    assert.deepEqual(record.lastQuery, { email: "vishwa@example.com" });
    assert.equal(jwt.verify(data.token, process.env.JWT_SECRET).userId, "user-123");
  } finally {
    await server.close();
  }
});

test("login rejects an incorrect password", async () => {
  const record = {
    current: {
      _id: "user-123",
      name: "Vishwa",
      email: "vishwa@example.com",
      password: await bcrypt.hash("Correct@123", 10),
      role: "fan",
    },
  };
  const server = await buildTestServer(record);
  try {
    const response = await post(server.baseUrl, "/api/auth/login", {
      email: "vishwa@example.com",
      password: "Wrong@123",
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      message: "Invalid email or password",
    });
  } finally {
    await server.close();
  }
});

test("login rejects an unknown email", async () => {
  const server = await buildTestServer({});
  try {
    const response = await post(server.baseUrl, "/api/auth/login", {
      email: "missing@example.com",
      password: "Test@12345",
    });
    assert.equal(response.status, 401);
  } finally {
    await server.close();
  }
});

test("admin login lets admins in and turns fans away", async () => {
  const record = {
    current: {
      _id: "user-123",
      name: "Vishwa",
      email: "vishwa@example.com",
      password: await bcrypt.hash("Test@12345", 10),
      role: "fan",
    },
  };
  const server = await buildTestServer(record);
  const login = (password) =>
    post(server.baseUrl, "/api/auth/login", {
      email: "vishwa@example.com",
      password,
      as: "admin",
    });
  try {
    const fan = await login("Test@12345");
    assert.equal(fan.status, 403);
    assert.equal("token" in (await fan.json()), false);
    assert.equal((await login("Wrong@123")).status, 401);

    record.current.role = "admin";
    const admin = await login("Test@12345");
    assert.equal(admin.status, 200);
    assert.equal((await admin.json()).user.role, "admin");
  } finally {
    await server.close();
  }
});

test("login rejects missing credentials", async () => {
  const server = await buildTestServer({});
  try {
    const response = await post(server.baseUrl, "/api/auth/login", {
      email: "vishwa@example.com",
    });
    assert.equal(response.status, 400);
  } finally {
    await server.close();
  }
});
