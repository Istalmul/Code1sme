// Subset of the Cloud API webhook payload that we read.
// Ref: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples

export interface WebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: { display_phone_number?: string; phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: WaMessage[];
        statuses?: unknown[];
        errors?: unknown[];
      };
    }>;
  }>;
}

export interface WaMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  button?: { payload?: string; text?: string };
}

export type IncomingInput =
  | { kind: 'text'; text: string }
  | { kind: 'reply'; id: string; title: string }
  | { kind: 'other'; type: string };

export interface IncomingMessage {
  id: string;
  from: string;
  phoneNumberId: string;
  profileName: string | null;
  input: IncomingInput;
}

/** Channel-agnostic messages produced by the flow engine. */
export type Outbound =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: Array<{ id: string; title: string }>; header?: string; footer?: string }
  | {
      kind: 'list';
      text: string;
      button: string;
      sections: Array<{ title?: string; rows: Array<{ id: string; title: string; description?: string }> }>;
      header?: string;
      footer?: string;
    };
