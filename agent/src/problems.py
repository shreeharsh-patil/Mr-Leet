"""Private mentor notes for each practice problem.

The web app (web/lib/problems.ts) owns the statement and tests. These notes are
what Ducky knows as the "senior dev": the key insight, common mistakes and a
ladder of hints. Keep the ids in sync with the web app.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class MentorNotes:
    id: str
    title: str
    signature: str
    statement: str
    insight: str
    pitfalls: list[str] = field(default_factory=list)
    hint_ladder: list[str] = field(default_factory=list)
    optimal: str = ""


PROBLEMS: dict[str, MentorNotes] = {
    p.id: p
    for p in [
        MentorNotes(
            id="two-sum",
            title="Two Sum",
            signature="function twoSum(nums, target)",
            statement="Return indices of the two numbers in nums that add up to target. Exactly one answer exists; an element can't be used twice.",
            insight="For each number, the partner you need is target minus that number. Remember numbers you've already seen in a hash map from value to index, and check for the partner before inserting the current number.",
            pitfalls=[
                "Nested loops give O(n squared); fine as a first step but ask if they can do better",
                "Inserting the current number before checking can pair an element with itself",
                "Returning values instead of indices",
            ],
            hint_ladder=[
                "If you're looking at the number 2 and the target is 9, what number are you hoping to find?",
                "What data structure answers 'have I seen this value before?' in constant time?",
                "Walk the array once; for each number compute the complement, look it up, otherwise store the number with its index.",
            ],
            optimal="O(n) time, O(n) space with a hash map.",
        ),
        MentorNotes(
            id="valid-parentheses",
            title="Valid Parentheses",
            signature="function isValid(s)",
            statement="Return true if every bracket in s is closed by the same type in the correct order.",
            insight="The most recent unmatched opener must be closed first: last in, first out, so use a stack. Push openers; on a closer, the top of the stack must be its matching opener.",
            pitfalls=[
                "Only counting brackets misses order, like '([)]'",
                "Forgetting to check the stack is empty at the end, like '(('",
                "Popping from an empty stack on a leading closer",
            ],
            hint_ladder=[
                "When you see a closing bracket, which opening bracket must it match: the first one or the most recent one?",
                "Which data structure gives you the most recent item first?",
                "Push openers; on a closer, pop and compare with a map of closer to opener; at the end the stack must be empty.",
            ],
            optimal="O(n) time, O(n) space with a stack.",
        ),
        MentorNotes(
            id="best-time-stock",
            title="Best Time to Buy and Sell Stock",
            signature="function maxProfit(prices)",
            statement="Buy one day and sell a later day; return the maximum profit or 0.",
            insight="Sweep left to right keeping the lowest price seen so far; at each day the best sale is today's price minus that minimum.",
            pitfalls=[
                "Using the global minimum and maximum ignores that you must buy before you sell",
                "Starting max profit at a negative value instead of 0",
            ],
            hint_ladder=[
                "If you sell today, which earlier day would you have wanted to buy on?",
                "Can you keep that best buying price as you walk forward, instead of looking back each time?",
                "Track minPrice and maxProfit in one pass; update minPrice first or profit first, and think about which order is correct.",
            ],
            optimal="O(n) time, O(1) space.",
        ),
        MentorNotes(
            id="climbing-stairs",
            title="Climbing Stairs",
            signature="function climbStairs(n)",
            statement="Count distinct ways to climb n steps taking 1 or 2 steps at a time.",
            insight="To stand on step n your last move came from step n minus 1 or n minus 2, so ways(n) = ways(n-1) + ways(n-2). That is Fibonacci; keep two variables.",
            pitfalls=[
                "Plain recursion without memo is exponential and times out at n = 45",
                "Off-by-one base cases: ways(1) = 1, ways(2) = 2",
            ],
            hint_ladder=[
                "Think about your very last move onto step n. Where could you have been standing just before?",
                "So how does the answer for n relate to the answers for smaller steps?",
                "Build it bottom up from the base cases, keeping only the previous two answers.",
            ],
            optimal="O(n) time, O(1) space.",
        ),
        MentorNotes(
            id="longest-substring",
            title="Longest Substring Without Repeating Characters",
            signature="function lengthOfLongestSubstring(s)",
            statement="Return the length of the longest substring of s with all distinct characters.",
            insight="Sliding window: expand the right edge; when the new character is already inside the window, move the left edge just past its previous occurrence. A map from character to last index lets the left edge jump.",
            pitfalls=[
                "Moving the left edge backwards, for example on 'abba'; use max(left, lastIndex + 1)",
                "Checking every substring is O(n cubed)",
                "Forgetting the empty string returns 0",
            ],
            hint_ladder=[
                "If 'abc' has no repeats and the next letter is 'a', do you really need to restart from scratch?",
                "Picture a window with a left and a right edge. Which edge moves when you see a duplicate?",
                "Keep a map of each character's last index; when you see a repeat inside the window, jump left to one past it, then update the best length.",
            ],
            optimal="O(n) time, O(alphabet) space.",
        ),
        MentorNotes(
            id="merge-intervals",
            title="Merge Intervals",
            signature="function merge(intervals)",
            statement="Merge all overlapping intervals and return them sorted by start. Touching intervals like [1,4] and [4,5] merge.",
            insight="Sort by start. Then any overlap can only be with the last merged interval: if the current start is at most the last end, extend the end to the max; otherwise start a new interval.",
            pitfalls=[
                "Not sorting first",
                "Using the current end instead of the max end, for example [1,4] and [2,3]",
                "Using strict less than, so touching intervals don't merge",
            ],
            hint_ladder=[
                "Would this be easier if the intervals arrived in some particular order?",
                "After sorting by start, which previous interval could the current one possibly overlap with?",
                "Keep a result list; compare each interval with the last one in the result, then either extend its end with max or push a new interval.",
            ],
            optimal="O(n log n) for the sort, O(n) output.",
        ),
    ]
}

DEFAULT_PROBLEM_ID = "two-sum"


def problem_catalog() -> str:
    """A one-line list of problems, for the open_problem tool description."""
    return ", ".join(f"{p.id} ({p.title})" for p in PROBLEMS.values())
