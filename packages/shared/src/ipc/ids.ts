import { z } from "zod";

export const ProjectIdSchema = z.string().min(1);
export const ReviewIdSchema = z.string().min(1);
