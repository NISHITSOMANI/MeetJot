/** @type {import('tailwindcss').Config} */
module.exports = {
    content: [
        "./src/**/*.{js,jsx,ts,tsx}",
        "./public/index.html"
    ],
    theme: {
        extend: {
            colors: {
                midnight: "#0f172a",
                lagoon: "#1e293b",
                accent: "#7dd3fc",
                success: "#4ade80",
                danger: "#f87171"
            },
            boxShadow: {
                card: "0 24px 48px -24px rgba(15, 23, 42, 0.65)"
            }
        }
    },
    plugins: []
};
