const DISCORD_EPOC = 1420070400000n;

// Not used as the approach in the implementation was changed, but keeping this here anyway
const getTimestampFromSnowflake = (snowflake) => {
    const snowflakeBigInt = BigInt(snowflake);
    // Magic number is simply the bit shift for the timestamp portion of a Discord snowflake
    const timestampBigInt = (snowflakeBigInt >> 22n);
    const unixTimestampMs = timestampBigInt + DISCORD_EPOC;
    return Number(unixTimestampMs);
}


const getSecondsInMilliseconds = (numberOfSeconds) => numberOfSeconds * 1000;
const getMinutesInMilliseconds = (numberOfMinutes) => numberOfMinutes * getSecondsInMilliseconds(60)

/**
 * Based on the Discord API documentation: https://discord.com/developers/docs/resources/message#message-object-message-types
 * 
 * Messages with these types cannot be deleted.
 * 
 * 1 - RECIPIENT_ADD
 * 2 - RECIPIENT_REMOVE
 * 3 - CALL	
 * 4 - CHANNEL_NAME_CHANGE
 * 5 - CHANNEL_ICON_CHANGE
 * 21 - THREAD_STARTER_MESSAGE
 */
const UNDELETABLE_MESSAGE_TYPES = new Set([1, 2, 3, 4, 5, 21 ]);


class DiscordMessageDeleter {
    constructor({
        authorId,
        authorization,
        channelId,
        deleteInterval = getSecondsInMilliseconds(3),
        errorInterval = getSecondsInMilliseconds(20),
        guildId,
        maxErrorCount = 3,
        maxId,
        maxMessagesToQueue = 500,
        maxRetryCount = 3,
        minId,
        pinned,
        has,
        searchInterval = getSecondsInMilliseconds(20),
        shouldQueueMessage = () => true,
        sortOrder = "desc",
    }) {
        if ("asc" !== sortOrder && "desc" !== sortOrder) {
            throw new Error(`Invalid sortOrder value '${sortOrder}', must be either 'asc' or 'desc'.`);
        }

        if (typeof authorId !== "string" || authorId.length === 0) {
            throw new Error("authorId must be a non-empty string, the script is intended to enable you to delete your own messages.");
        }

        if (typeof guildId !== "string" && typeof channelId !== "string") {
            throw new Error("Either the channelId or guildId parameter must be provided.");
        }

        this.authorization = authorization;
        this.channelId = channelId;
        this.minId = minId;
        this.maxId = maxId;
        this.sortOrder = sortOrder;
        this.searchUrl = guildId ? new URL(`https://discord.com/api/v9/guilds/${guildId}/messages/search`) : new URL(`https://canary.discord.com/api/v9/channels/${channelId}/messages/search`);
        this.messagesToDelete = [];
        this.deletedMessageIds = new Set();
        this.queuedMessages = new Set();
        this.messageToDeleteIndex = 0;
        this.isStopped = true;
        this.isQueuingMessages = false;
        this.totalMessageCount = null;
        this.minId = null;
        this.maxId = null;
        this.searchInterval = searchInterval;
        this.deleteInterval = deleteInterval;
        this.maxRetryCount = maxRetryCount;
        this.currentRetryCount = 0;
        this.skippedMessages = [];
        this.maxMessagesToQueue = maxMessagesToQueue;
        this.maxErrorCount = maxErrorCount;
        this.errorInterval = errorInterval;
        this.currentErrorCount = 0;
        this.errorInterval = null;
        this.shouldQueueMessage = shouldQueueMessage;
        
        this.setSearchParameter("author_id", authorId);
        if (guildId) {
            this.setSearchParameter("channel_id", channelId);
        }
        this.setSearchParameter("sort_by", "timestamp");
        this.setSearchParameter("sort_order", sortOrder);
        this.setSearchParameter("offset", "0");
        this.setSearchParameter("min_id", minId);
        this.setSearchParameter("max_id", maxId);
        this.setSearchParameter('has', has);
        this.setSearchParameter('pinned', pinned);
    }

    copy() {
        return new DiscordServerMessageDeleter({
            authorId: this.searchUrl.searchParams.get("author_id"),
            authorization: this.authorization,
            channelId: this.searchUrl.searchParams.get("channel_id"),
            deleteInterval: this.deleteInterval,
            errorInterval: this.errorInterval,
            guildId: this.guildId,
            maxErrorCount: this.maxErrorCount,
            maxId: this.maxId,
            maxMessagesToQueue: this.maxMessagesToQueue,
            maxRetryCount: this.maxRetryCount,
            minId: this.minId,
            pinned: this.searchUrl.searchParams.get('pinned'),
            has: this.searchUrl.searchParams.get('has'),
            searchInterval: this.searchInterval,
            shouldQueueMessage: this.shouldQueueMessage,
            sortOrder: this.sortOrder,            
        });
    }

    get totalMessagesCount() {
        return this.queuedMessages.size;
    }

    get currentDeletedMessagesCount() {
        return this.deletedMessageIds.size;
    }

    get messageToDelete() {
        return this.messagesToDelete[this.messageToDeleteIndex];
    }

    setSearchParameter(key, value) {
        if (value) {
            this.searchUrl.searchParams.set(key, value);
        }
    }

    start() {
        this.isStopped = false;
        
        this.errorInterval = setInterval(() => {
            this.checkForErrorCancellation();
        }, this.errorInterval)

        this.queueMessages({ shouldRun: true });
    }

    stop() {
        this.isStopped = true;
        this.isQueueingMessages = false;
        clearInterval(this.errorInterval);
    }

    checkForErrorCancellation() {
        if (this.currentErrorCount >= this.maxErrorCount) {
            console.log(`Exceeded the maximum error count of ${this.maxErrorCount} within ${this.maxErrorResetTime / 1000} seconds, stopping the deleter to avoid further issues.`);
            this.stop();
        }
    }

    async queueMessages(shouldRun = false) {
        if (this.isStopped) { 
            console.log(`Deleter was stopped before searching completed, stopping search.`)
            return;
        }

        // Update the approapriate minId/maxId based on the previous search, this helps us avoid tracking a search offset
        if (this.sortOrder === "asc" && this.minId) {
            this.setSearchParameter("min_id", this.minId);          
        } else if (this.sortOrder === "desc" && this.maxId) {
            this.setSearchParameter("max_id", this.maxId);
        }

        try {
            const searchResponse = await fetch(this.searchUrl.toString(), {
                headers: {
                    "Authorization": this.authorization,
                },
                credentials: 'include',
            });
            const searchResponseData = await searchResponse.json();

            if (searchResponse.status === 500) {
                this.stop();
                console.error("Discord returned a 500 error. Stopped the deleter.");
                console.error(searchResponseData);
                this.isQueuingMessages = false;
                return;
            }

            // For some reason this search API returns each message object as an array
            const currentMessages = searchResponseData.messages.map(messageResult => messageResult[0]);
            const lastMessageIndex = currentMessages.length - 1;

            if (currentMessages.length === 0) {
                console.log("All messages for the configured deletion have been queued.");
                console.log(`A total of ${this.queuedMessages.size} messages have been queued for deletion.`);
                this.isQueuingMessages = false;
                return;
            }

            this.isQueuingMessages = true;

            const firstMessageTimestamp = currentMessages[0]?.timestamp;
            const lastMessageTimestamp = currentMessages[lastMessageIndex]?.timestamp;
            const firstMessageDate = new Date(firstMessageTimestamp);
            const lastMessageDate = new Date(lastMessageTimestamp);

            const originalQueueCount = this.totalMessagesCount;
            // Discord cache can be finnicky when mass deleting and may return already deleted messages in a case where Discord cache has not yet updated
            // This shouldn't happen given the search logic updates the minId/maxId respective to sort order,
            // but I do not trust the API, I've seen it do some strange things
            const messagesToQueueForDeletion = currentMessages.filter(message => !UNDELETABLE_MESSAGE_TYPES.has(message.type) && !this.queuedMessages.has(message.id));
            for (const messageToQueue of messagesToQueueForDeletion) {
                if (this.totalMessagesCount >= this.maxMessagesToQueue) {
                    break;
                }

                if (this.shouldQueueMessage(messageToQueue)) {
                    this.messagesToDelete.push(messageToQueue);
                    this.queuedMessages.add(messageToQueue.id);
                }
            }

            const newQueueCount = this.totalMessagesCount;
            const queueBetweenText = this.sortOrder === "asc" ? `${firstMessageDate.toLocaleString()} - ${lastMessageDate.toLocaleString()}` : `${lastMessageDate.toLocaleString()} - ${firstMessageDate.toLocaleString()}`;

            console.log(`Queued ${this.totalMessagesCount - originalQueueCount} messages for deletion from ${queueBetweenText}, total queued messages: ${newQueueCount}.`);

            // Depending on the sort order, we want to either increase the minId or decrease the maxId to limit the next search request.
            if (this.sortOrder === "asc") { 
                this.minId = currentMessages[lastMessageIndex]?.id ?? this.minId;
            } else if (this.sortOrder === "desc") {
                this.maxId = currentMessages[lastMessageIndex]?.id ?? this.maxId;
            }

            if (this.totalMessagesCount >= this.maxMessagesToQueue) {
               console.log(`Reached the maximum number of messages to queue for deletion (${this.maxMessagesToQueue}), stopping search.`); 
               this.isQueuingMessages = false;
               return;
            }

            console.log(`Will queue more messages in ${this.searchInterval / 1000} seconds..`);
            setTimeout(() => {
                this.queueMessages();
            }, this.searchInterval);

            if (shouldRun) {
                this.deleteMessages();
            }

        } catch(error) {
            console.error("Something went wrong trying to search for messages.");
            console.error(error);
        }
    }

    async deleteMessage() {
        const deleteUrl = `https://discord.com/api/v9/channels/${this.channelId ?? this.messageToDelete.channel_id}/messages/${this.messageToDelete.id}`;
        
        return await fetch(deleteUrl, {
            method: 'DELETE',
            "headers": {
                "Authorization": this.authorization,
            },
            credentials: 'include',
        });
    }

    async deleteMessages() {
        // This function is called recursively via setTimeout with a delay between each call to avoid rate limiting
        // it uses state stored on the class instance to track progress

        // If stop has been called during the timeout period, bail early
        if (this.isStopped) {
            console.warn('Deleter was stopped, deleting is incomplete and has been stopped.');
            console.log("Skipped / failed messages:");
            console.log(this.skippedMessages);
            return;
        }

        // Every 50 messages, increase the delay to help avoid rate limiting, this does not yet account for retries, but should be negligible
        let deleteInterval = this.messageToDeleteIndex % 50 === 0 ? this.deleteInterval + 3200 : this.deleteInterval;


        try {
            const deleteMessageResponse = await this.deleteMessage();
            const deleteMessageResponseStatus = deleteMessageResponse.status;

            if (deleteMessageResponseStatus === 204) {
                this.deletedMessageIds.add(this.messageToDelete.id);          
                console.log(`Successfully deleted message ID '${this.messageToDelete.id}'. Total deleted messages: ${this.currentDeletedMessagesCount} of ${this.totalMessagesCount}${this.isQueuingMessages ? ' (still queueing messages)' : ''}`);
                this.currentRetryCount = 0;
            } else if (deleteMessageResponseStatus === 404) {
                const deleteResponseData = await deleteMessageResponse.json();
                // error message is "Unknown Message"
                if (deleteResponseData.code === 10008) {
                    console.log(this.messageToDelete);
                    throw { message: this.messageToDelete, reason: "Message not found (404 - Unknown Message) when attempting to delete.", response: deleteResponseData };
                }

                throw { message: this.messageToDelete, reason: "Unhandled 404 when attempting to delete.", response: deleteResponseData };
            
            } else if (deleteMessageResponseStatus === 429) {
                const rateLimitData = await deleteMessageResponse.json();
                deleteInterval = rateLimitData.global ? getMinutesInMilliseconds(5) : rateLimitData.retry_after ? rateLimitData.retry_after + getMinutesInMilliseconds(1) : getMinutesInMilliseconds(1);
                const rateLimitType = rateLimitData.global ? "global" : "per-route";
                console.warn(`Hit a ${rateLimitType} rate limit trying to delete message ID '${this.messageToDelete.id}' at index ${this.messageToDeleteIndex}, retrying after ${deleteInterval}ms.`);
                this.retryingMessage = this.messageToDelete;
                this.currentRetryCount += 1;
            } else if (deleteMessageResponseStatus === 503) {
                this.currentRetryCount += 1;
                console.log(`Failed to delete '${this.messageToDelete.id} at index ${this.messageToDeleteIndex} due to a 503, retrying ${this.currentRetryCount}/${this.maxRetryCount} times.`);
                this.retryingMessage = this.messageToDelete;
            } else {
                const deleteResponseData = await deleteMessageResponse.json();
                throw { 
                    message: this.messageToDelete,
                    reason: `Unhandled delete response status code '${deleteMessageResponseStatus}'`,
                    response: deleteResponseData
                }
            }
        } catch (error) {
            if ('message' in error && 'reason' in error && 'response' in error) {
                console.error(error.reason);
                this.skippedMessages.push(error);
                this.deletedMessageIds.add(error.message.id);
            } else {
                console.error(error);
                console.warn(`Something went wrong trying to delete message ID '${this.messageToDelete.id}', marking the message as skipped/deleted and continuing.`);
                this.deletedMessageIds.add(this.messageToDelete.id);
                this.skippedMessages.push(
                    { message: this.messageToDelete, reason: "Exception thrown during delete attempt", error: error }
                );
            }
        }

        // If the current run was the last retry attempt of a failed delete, clean it up and move on
        if (this.currentRetryCount > this.maxRetryCount) {
            console.warn(`Exceeded the maximum retry count of ${this.maxRetryCount} for message ID '${this.retryingMessage.id}' at index ${this.messageToDeleteIndex}, skipping this message and continuing.`);
            this.skippedMessages.push(
                { message: this.retryingMessage, reason: "Exceeded max retry count on 503 responses." }
            );
            this.deletedMessageIds.add(this.retryingMessage.id);
            
            this.retryingMessage = null;
            this.currentRetryCount = 0;
        }

        if (this.currentRetryCount === 0) {
            this.messageToDeleteIndex += 1;
        }

        const hasFinishedDeleting = this.messageToDeleteIndex >= this.messagesToDelete.length;

        if (hasFinishedDeleting) {
            this.isStopped = true;
            console.log(`No more messages to delete. Successfully deleted ${this.currentDeletedMessagesCount} messages.`);
            console.log("Skipped / failed messages:");
            console.log(this.skippedMessages);
            return;
        }

        setTimeout(() => {
            this.deleteMessages();
        }, deleteInterval);
    }
}
