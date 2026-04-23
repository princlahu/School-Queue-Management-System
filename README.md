[README.md](https://github.com/user-attachments/files/27000619/README.md)
# School Queue Management System 🏫

A modern, fast, and digital Queue Management System tailored for educational institutions (schools, universities). It allows students to grab digital tickets, wait for their turn, and displays the current serving numbers on a public screen.

## 🚀 Features
- **Role-Based Access Control:** Differentiated dashboards for `Admin`, `Staff`, and `Students`.
- **Real-Time Queue:** Powered by Redis Cloud to ensure ultra-fast ticket generation and queue updates.
- **Public Display Dashboard:** A dedicated screen route (`/display`) to show which tickets are currently being served.
- **Daily Automated Resets:** A Cron job runs every midnight to clear all active queues and tickets automatically.
- **Ticket History & Analytics:** Every completed or cancelled ticket is permanently logged into Supabase (PostgreSQL) for administrative review.

## 🛠 Tech Stack
- **Frontend:** React, TypeScript, Vite, React Router, TailwindCSS (if applicable), React Hot Toast
- **Backend:** Node.js, Express.js, node-cron
- **Database / Auth:** Supabase (PostgreSQL & Authentication)
- **In-Memory Cache:** Redis Cloud

## 📦 Installation & Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/yourusername/school-queue-system.git
   cd school-queue-system
   ```

2. **Backend Setup**
   ```bash
   cd backend
   npm install
   ```
   Create a `.env` file in the `backend/` directory:
   ```env
   SUPABASE_URL=your_supabase_url
   SUPABASE_KEY=your_supabase_anon_key
   SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
   REDIS_PASSWORD=your_redis_password
   REDIS_HOST=your_redis_host
   REDIS_PORT=your_redis_port
   PORT=5000
   ```
   Start the backend server:
   ```bash
   npm run dev
   ```

3. **Frontend Setup**
   ```bash
   cd ../frontend
   npm install
   ```
   *(If your frontend needs env variables, add them in `frontend/.env`)*
   Start the frontend app:
   ```bash
   npm run dev
   ```

## 🎮 How to Use
1. **Students** log in, select the desired counter (e.g., "Secretary"), and click "Get Ticket".
2. **Staff Members** log in, go to the Staff Dashboard, and click "Call Next" to serve the next student in line.
3. **Public Display** (`http://localhost:5173/display`) is meant to be kept open on a monitor in the waiting hall to alert students when it's their turn.

## 📄 Documentation
For detailed documentation, architectural decisions, and an in-depth project overview, please refer to [DOKUMENTIMI.md](./DOKUMENTIMI.md).
