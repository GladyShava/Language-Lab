"use client";

import { createContext, type Dispatch, type SetStateAction } from "react";

export type PracticeBackAction = () => void;

export const PracticeBackContext = createContext<Dispatch<SetStateAction<PracticeBackAction | null>> | null>(null);
