# Krikbuzz Live — Backend

## Setup

1. Open a terminal in the `backend` folder.
2. Install dependencies:

   ```bash
   npm install
   ```
3. Create a `.env` file in this folder (do not commit it):

   ```env
   PORT=5000
   MONGO_URI=your_mongodb_connection_string
   JWT_SECRET=use_a_long_random_secret_here
   ```
4. Start the development server:

   ```bash
   npm run dev
   ```

## Available endpoints

- `GET /api/health` — health check
- `POST /api/auth/signup` — create a fan account and return a JWT

### Signup request

```json
{
  "name": "Example Fan",
  "email": "fan@example.com",
  "password": "a-strong-password"
}
```

Successful signup returns HTTP `201` with a JWT and a public user object. The password is never returned. Public signup always assigns the `fan` role; admin privileges must be granted through a trusted administrative process.

## Tests

Run:

```bash
npm test
```

The `.env` file and `node_modules` directory are excluded from version control. Never share real database credentials or JWT secrets.
