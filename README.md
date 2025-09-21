# Automated Discord Message Deletion

Not my best code, some negligible edge case bugs, but it works. I have used this script to delete over 100k messages across servers and direct messages.

At the time of writing, Discord does not have APIs available for bulk message deletion, Discord provides no way for a user to delete all (or a selective amount) of their messages from a given server or DM. Using your user token as a bot token is against ToS, and whilst these scripts may also be against ToS, 

The script immitates manual deletion, albeit some variance could be added to the delete interval delay to make requests inconsistent.

## Disclaimer

The script does not send your information anywhere, your token, and any other data (provided identifiers, processed messages) is only strictly processed in your browser and handled by the script - nothing is sent externally except to Discord. This is extremely evident to anyone who can read the code.

The script only allows you to delete messages that you already have permission to delete, the script is only intended to delete your own messages, or delete messages enmasse for others where requested and where you have permission to do so.

It is 100% your responsibility to ensure that your search configuration is accurate, once the script is used and messages are deleted, there is no going back. **I take no responsibility for your negligence or misuse of the script.**

## How it works

By default a search query is made every 20 seconds based on the provided options, the messages returned from the search are queued for deletion. After the first search the deleter will delete a message every 3 seconds by default, this is to avoid hitting rate limits. The User APIs do not provide rate limit headers, so rate limits cannot be accurately dynamically avoided.

By default the deleter will only queue up to 500 messages at a time, you can change this using the `maxMessagesToQueue` paramter, the most I've had it run on at once is ~8000.

If the deleter encounters 3 errors within 20 seconds it will automatically abort to avoid hitting the API with dead requests. It's assumed something has gone very wrong.

## Getting Started

For getting the required configuration see [Getting Configuration](#getting-configuration)

1. In a new tab of your preferred browser, open the developer tools (e.g. right click and inspect, F12, CMD+OPT+I)
2. Navigate to the official Discord site and login via the browser
3. Copy the code of the script you wish to use into the console of the developer tools
4. Continue to the script specific instructions below

### Deleting Server Messages

To delete messages from a server, the `guildId` must be provided, You can instantiate the `DiscordMessageDeleter` like so:

```js
let messageDeleter = new DiscordMessageDeleter({
    authorization: 'provide your token',
    authorId: 'provide your author id',
    guildId: 'provide your server id',
});
messageDeleter.start();
```

### Deleting Direct Messages

To delete messages from a direct message, do not provide the `guildId`, but provide the direct message channel id to the `channelId` parameter:

```js
let messageDeleter = new DiscordMessageDeleter({
    authorization: 'provide your token',
    authorId: 'provide your author id',
    channelId: 'provide your direct message id',
});
messageDeleter.start();
```

### Getting Configuration

You must have developer mode enabled:

Discord settings > Advanced > enable Developer Mode

#### authorization

From the browser with developer tools open:

1. Go to the Network tab of the developer tools
2. Clear all requests in the Network tab to make it easier
3. Perform a search in any chat
4. Filter the Network tab using the word "search"
5. Find the search request and select it
6. Inspect the Request Headers, look for the `Authorization` header
7. Copy the value of the `Authorization` header, this is your token

#### authorId

1. Click your profile icon at the bottom left
2. Copy User ID

You can also right click other users to copy their id.

#### channelId

The `channelId` is used to delete messages from direct messages, or when used with a `guildId` to limit deletions to a specific channel.

1. Right click the user under the Direct Messages list
2. Copy Channel ID

#### guildId

1. Right click the server for which you wish to delete messages
2. Copy Server ID 

### minId and/or maxId

You can provide specific message id's to prevent the deleter from deleting anything before/after respective to the `sortOrder` (desc by default, newest to oldest).

1. Click the ellipses menu for the message
2. Copy Message ID