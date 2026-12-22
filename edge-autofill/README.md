# Automatic application filling

This add-on updates the existing JobPilot unpacked Edge extension and its native messaging host. It does not change the website. Run `node edge-autofill/install.mjs` with the unpacked folder as its optional argument, then reload the extension in Edge and refresh application tabs. Previous files are backed up in the local JobPilot configuration folder.

Keep private data out of git. The host reads `~/.config/jobpilot/automatic.json` with an explicit array of allowed site hostnames in `sites`, an approved PDF SHA-256 in `approvedHash`, and local answer maps in `professional`, `address` and `postings`. Posting overrides use the hostname followed by a colon and the ATS path or First American jobSeqNo. Disable automated access by removing the hostname from the array. Only configure sites where automatic filling and upload are intended. Employers can retain draft data before submission.

The extension watches supported application pages for new controls. It does not advance, submit or solve challenges. Unsupported fields, uncertain choices and declarations require review. Run `node edge-autofill/test.mjs` with the repository Playwright dependencies installed.
