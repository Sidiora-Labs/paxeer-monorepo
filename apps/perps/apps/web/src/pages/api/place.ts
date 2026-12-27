import type { NextApiRequest, NextApiResponse } from "next";
import { region } from "../../server/place";

export default async function place(req: NextApiRequest, res: NextApiResponse) {
  res.json({ place: await region(req, res) });
}
