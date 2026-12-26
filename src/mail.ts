export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * Keeps emails in memory instead of sending them. The prototype shows them at
 * /dev/mailbox. A real mail server comes with the launch.
 */
export class TestMailbox implements Mailer {
  readonly mails: Mail[] = [];

  async send(mail: Mail): Promise<void> {
    this.mails.push(mail);
  }
}
