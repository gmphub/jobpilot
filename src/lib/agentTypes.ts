/** Data exchanged between the scoped browser bridge and the application runner. */
export interface AgentQuestion {
  id: string;
  label: string;
  options: string[];
  step?: number;
}

export interface AgentField extends AgentQuestion {
  kind: string;
  required: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  /** Only a country explicitly selected in the same employment form. */
  employmentCountry?: string;
}

export interface AgentFile {
  name: string;
  base64: string;
  sha256: string;
}

export type AgentValue = string | AgentFile;
