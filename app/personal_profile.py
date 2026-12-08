"""Candidate-authored profile and fixed scoring for daily interests."""

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints


AXES = (
    ("crafting", "Crafting", ("Making or repairing something with my hands.",
                              "Learning to use a new tool to build something.")),
    ("exploring", "Exploring", ("Looking up the story behind something I noticed.",
                                "Trying a small experiment to understand how something works.")),
    ("creating", "Creating", ("Expressing an idea through writing, photos, music, or art.",
                              "Coming up with a new design or a story of my own.")),
    ("connecting", "Connecting", ("Showing someone how to do something I enjoy.",
                                  "Learning a new hobby with other people.")),
    ("initiating", "Initiating", ("Inviting people to try an activity I came up with.",
                                  "Getting a group started on something new.")),
    ("planning", "Planning", ("Putting together an itinerary or plan for a day out.",
                              "Organizing the steps and supplies for a small personal project.")),
)
PROMPTS = [prompt for _, _, prompts in AXES for prompt in prompts]

Rating = Annotated[int, Field(strict=True, ge=1, le=5)]


class Introduction(BaseModel):
    introduction: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""


class Submission(Introduction):
    ratings: list[Rating] = Field(min_length=len(PROMPTS), max_length=len(PROMPTS))


def axes_for(ratings):
    return [{"id": ident, "label": label, "score": (ratings[index * 2] + ratings[index * 2 + 1]) / 2}
            for index, (ident, label, _) in enumerate(AXES)]
