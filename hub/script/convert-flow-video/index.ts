import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { z } from "zod"

export async function convertFlowVideo(source: string, destination: string) {
  const execute = promisify(execFile)
  await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-n",
      "-i",
      source,
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "23",
      "-movflags",
      "+faststart",
      destination,
    ],
    { timeout: 60_000 },
  )
  const { stdout } = await execute("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,width,height:format=duration",
    "-of",
    "json",
    destination,
  ])
  const probe = z
    .object({
      streams: z.tuple([
        z.object({
          codec_name: z.literal("h264"),
          width: z.literal(1280),
          height: z.literal(720),
        }),
      ]),
      format: z.object({ duration: z.coerce.number().positive() }),
    })
    .parse(JSON.parse(stdout))
  await execute("ffmpeg", ["-nostdin", "-v", "error", "-i", destination, "-f", "null", "-"], {
    timeout: 60_000,
  })
  return probe.format.duration
}
