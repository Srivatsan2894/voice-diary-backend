import "dotenv/config";
import express from "express";
import multer from "multer";
import axios from "axios";
import cors from "cors";
import fs from "fs";
import crypto from "crypto";

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ dest: "uploads/" });

// Load AssemblyAI key from .env
const ASSEMBLY_API_KEY = process.env.ASSEMBLYAI_API_KEY;

// 🧠 In-memory job store (Simple version)
const jobs = new Map();

if (!ASSEMBLY_API_KEY) {
  console.error("❌ ASSEMBLYAI_API_KEY is missing!");
  console.error("👉 Make sure you have a .env file with:");
  console.error("ASSEMBLYAI_API_KEY=your_key_here");
  process.exit(1);
}

/**
 * Health check
 */
app.get("/", (req, res) => {
  res.send("🚀 Voice Diary AI Server is running");
});

/**
 * Transcription endpoint
 */
app.post("/transcribe", upload.single("audio"), async (req, res) => {
  console.log("🎤 Transcription request received");

  try {
    if (!req.file) {
      return res.status(400).json({ error: "No audio file uploaded" });
    }

    const filePath = req.file.path;
    const jobId = crypto.randomUUID();
    console.log(`🆔 Starting Job: ${jobId}`);

    // Initialize Job
    jobs.set(jobId, { status: "processing", text: null, error: null });

    // Respond IMMEDIATELY (Prevent Timeout)
    res.json({ id: jobId, status: "processing" });

    // 🏃‍♂️ Run AssemblyAI in Background
    (async () => {
      try {
        console.log("📂 File received at:", filePath);

        // 1️⃣ Upload audio to AssemblyAI
        const audioData = fs.readFileSync(filePath);
        const uploadRes = await axios.post(
          "https://api.assemblyai.com/v2/upload",
          audioData,
          {
            headers: {
              authorization: ASSEMBLY_API_KEY,
              "content-type": "application/octet-stream",
            },
          }
        );

        const audioUrl = uploadRes.data.upload_url;
        console.log("☁️ Uploaded to AssemblyAI:", audioUrl);

        // 2️⃣ Request transcription
        const transcriptRes = await axios.post(
          "https://api.assemblyai.com/v2/transcript",
          {
            audio_url: audioUrl,
            summarization: true,
            summary_model: "informative",
            summary_type: "bullets"
          },
          {
            headers: {
              authorization: ASSEMBLY_API_KEY,
              "content-type": "application/json",
            },
          }
        );

        const transcriptId = transcriptRes.data.id;
        console.log(`🧠 [${jobId}] Transcript ID: ${transcriptId}`);

        // 3️⃣ Poll AssemblyAI (Background)
        let status = "queued";
        let text = "";
        let summary = "";

        while (status !== "completed" && status !== "error") {
          await new Promise((r) => setTimeout(r, 3000));

          const pollRes = await axios.get(
            `https://api.assemblyai.com/v2/transcript/${transcriptId}`,
            {
              headers: { authorization: ASSEMBLY_API_KEY },
            }
          );

          status = pollRes.data.status;
          // console.log(`⏳ [${jobId}] Status: ${status}`);

          if (status === "completed") {
            text = pollRes.data.text;
            summary = pollRes.data.summary;
          }

          if (status === "error") {
            throw new Error("AssemblyAI returned 'error'");
          }
        }

        // 4️⃣ Success
        jobs.set(jobId, { status: "completed", text, summary });
        console.log(`✅ [${jobId}] Finished`);

        // Cleanup
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

      } catch (err) {
        console.error(`🔥 [${jobId}] Failed: ${err.message}`);
        jobs.set(jobId, { status: "error", error: err.message });
      }
    })();

  } catch (error) {
    console.error("🔥 Transcription Request Error:", error);
    res.status(500).json({ error: "Request failed" });
  }
});

/**
 * Polling Endpoint (Frontend checks this)
 */
app.get("/poll/:id", (req, res) => {
  const jobId = req.params.id;
  const job = jobs.get(jobId);

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  res.json(job);
});

/**
 * Listen on all network interfaces
 * Makes it work on ANY Wi-Fi / Hotspot / Mobile
 */
const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Voice Diary AI server running on port ${PORT}`);
});
